#!/usr/bin/env python3
"""Read official tax news and print source briefs as JSON."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date, datetime, timezone
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from http.client import HTTPException
from io import BytesIO
import json
import os
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile
from time import monotonic
from typing import Optional
from urllib.parse import unquote, urljoin, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
import xml.etree.ElementTree as ET


@dataclass(frozen=True)
class Source:
    id: str
    country: str
    name: str
    url: str
    path_prefix: str
    format: str = 'rss'
    article_host: Optional[str] = None
    legacy_http_links: bool = False


SOURCES = (
    Source('us-irs-newsroom', 'US', 'Internal Revenue Service',
           'https://www.irs.gov/newsroom', '/newsroom/', 'irs-html'),
    Source('us-federal-register-irs', 'US', 'Federal Register (GovInfo)',
           'https://www.federalregister.gov/api/v1/documents.json?'
           'conditions%5Bagencies%5D%5B%5D=internal-revenue-service&order=newest&per_page=30',
           '/content/pkg/', 'federal-register', 'www.govinfo.gov'),
    Source('uk-govuk-tax-news', 'UK', 'GOV.UK (HMRC and HM Treasury)',
           'https://www.gov.uk/search/news-and-communications.atom?'
           'organisations%5B%5D=hm-revenue-customs&organisations%5B%5D=hm-treasury&order=updated-newest',
           '/government/', 'atom'),
    Source('uk-govuk-tax-policy', 'UK', 'GOV.UK (HMRC and HM Treasury)',
           'https://www.gov.uk/search/policy-papers-and-consultations.atom?'
           'organisations%5B%5D=hm-revenue-customs&organisations%5B%5D=hm-treasury&order=updated-newest',
           '/government/', 'atom'),
    Source('de-bmf-tax', 'DE', 'German Federal Ministry of Finance',
           'https://www.bundesfinanzministerium.de/SiteGlobals/Functions/RSSFeed/DE/Steuern/RSSSteuern.xml',
           '/Content/'),
    Source('de-bmas-news', 'DE', 'German Federal Ministry of Labour and Social Affairs',
           'https://www.bmas.de/SiteGlobals/Functions/RSSFeed/DE/RSSNewsfeed/RSSNewsfeed.xml',
           '/DE/', legacy_http_links=True),
    Source('pl-eli-laws', 'PL', 'Dziennik Ustaw (Polish Sejm ELI)',
           'https://api.sejm.gov.pl/eli/acts/search?publisher=DU&limit=35&sortBy=position&sortDir=desc',
           '/api/acts/DU/', 'polish-eli', 'eli.gov.pl'),
    Source('pl-zus-news', 'PL', 'Polish Social Insurance Institution (ZUS)',
           'https://www.zus.pl/o-zus/aktualnosci/-/asset_publisher/aktualnosci/rss', '/-/'),
    Source('fr-bofip-tax', 'FR', 'BOFiP-Impôts (DGFiP)',
           'https://bofip.impots.gouv.fr/bofip/ext/rss.xml?actualites=1&maxR=50&maxJ=60',
           '/bofip/'),
    Source('es-aeat-news', 'ES', 'Agencia Tributaria',
           'https://sede.agenciatributaria.gob.es/Sede/todas-noticias.xml', '/Sede/'),
    Source('it-agenzia-entrate', 'IT', 'Agenzia delle Entrate',
           'https://www.agenziaentrate.gov.it/portale/c/portal/rss/entrate?'
           'idrss=0753fcb1-1a42-4f8c-f40d-02793c6aefb4', '/portale/'),
    Source('it-inps-news', 'IT', 'Istituto Nazionale della Previdenza Sociale (INPS)',
           'https://www.inps.it/it/it.rss.news.xml', '/it/it/inps-comunica/notizie/'),
    Source('se-skatteverket-news', 'SE', 'Skatteverket',
           'https://www.skatteverket.se/4.dfe345a107ebcc9baf800017640/'
           '12.dfe345a107ebcc9baf800017646.portlet?state=rss&sv.contenttype=text%2Fxml%3Bcharset%3DUTF-8',
           '/omoss/', legacy_http_links=True),
    Source('pt-diario-republica', 'PT', 'Diário da República (Série I)',
           'https://files.diariodarepublica.pt/rss/serie1.xml', '/1s/'),
    Source('pt-diario-republica-orders', 'PT', 'Diário da República (Série II)',
           'https://files.diariodarepublica.pt/rss/serie2.xml', '/2s/'),
)
COUNTRIES = tuple(dict.fromkeys(source.country for source in SOURCES))
SOURCES_BY_ID = {source.id: source for source in SOURCES}
TIMEOUT_SECONDS = 12
MAX_FEED_BYTES = 1_000_000
MAX_EVIDENCE_BYTES = 3_000_000
MAX_EVIDENCE_CHARS = 12_000
MAX_FEED_ITEMS = 400
MAX_BRIEFS_PER_SOURCE = 50
USER_AGENT = 'IncomeTally tax-news reader/1.1'
FETCH_ERRORS = (OSError, ValueError, HTTPException, ET.ParseError)
PDF_WHEEL_ENV = 'INCOMETALLY_NEWS_PDF_WHEEL'


def warn(message):
    print(message, file=sys.stderr)


def official_url(url, host):
    """Match the exact HTTPS host or its www alias."""
    if not isinstance(url, str) or re.search(r'[\s\\\x00-\x1f\x7f]', url):
        return False
    try:
        parts = urlsplit(url)
        return (
            parts.scheme == 'https'
            and parts.netloc.lower().removeprefix('www.') == host.lower().removeprefix('www.')
        )
    except ValueError:
        return False


class OfficialRedirects(HTTPRedirectHandler):
    max_redirections = 3
    max_repeats = 1

    def __init__(self, host):
        super().__init__()
        self.host = host

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not official_url(newurl, self.host):
            raise ValueError('Redirect left the official HTTPS host')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url, byte_limit):
    host = urlsplit(url).hostname
    if not host or not official_url(url, host):
        raise ValueError('An official HTTPS URL is required')

    request = Request(url, headers={'User-Agent': USER_AGENT, 'Accept-Encoding': 'identity'})
    deadline = monotonic() + TIMEOUT_SECONDS
    opener = build_opener(OfficialRedirects(host))
    with opener.open(request, timeout=TIMEOUT_SECONDS) as response:
        chunks = bytearray()
        while len(chunks) <= byte_limit:
            if monotonic() >= deadline:
                raise TimeoutError('Official response exceeded the time limit')
            chunk = response.read1(min(65_536, byte_limit + 1 - len(chunks)))
            if not chunk:
                break
            chunks.extend(chunk)
        if len(chunks) > byte_limit:
            raise ValueError('Official response exceeded the size limit')
        return bytes(chunks), response.geturl(), response.headers


def article_url(source, url, base_url=None):
    if not isinstance(url, str) or not url.strip():
        return None

    host = source.article_host or urlsplit(source.url).hostname
    try:
        absolute = urljoin(base_url or source.url, url.strip())
        parts = urlsplit(absolute)
        if source.legacy_http_links and parts.scheme == 'http':
            absolute = urlunsplit(parts._replace(scheme='https'))
            parts = urlsplit(absolute)
    except ValueError:
        return None
    decoded_path = unquote(parts.path)
    if (not official_url(absolute, host) or '\\' in decoded_path
            or not posixpath.normpath(decoded_path).startswith(source.path_prefix)):
        return None
    # ZUS adds an asset-list return link to every news URL. The document's
    # canonical address doesn't include it.
    query = '' if source.id == 'pl-zus-news' and parts.query.startswith('redirect=') else parts.query
    return urlunsplit(parts._replace(query=query, fragment=''))


class PlainText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self.hidden = 0

    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style', 'template'):
            self.hidden += 1

    def handle_endtag(self, tag):
        if tag in ('script', 'style', 'template') and self.hidden:
            self.hidden -= 1

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def plain_text(text):
    if not isinstance(text, str):
        return ''
    parser = PlainText()
    parser.feed(text)
    parser.close()
    return ' '.join(' '.join(parser.parts).split())


def normalize_date(value):
    if not isinstance(value, str) or not value.strip():
        return None

    value = value.strip()
    if re.fullmatch(r'\d{4}-\d{2}-\d{2}', value):
        try:
            return date.fromisoformat(value).isoformat()
        except ValueError:
            return None

    if re.fullmatch(r'\d{2}[/.]\d{2}[/.]\d{4}', value):
        try:
            return datetime.strptime(value.replace('.', '/'), '%d/%m/%Y').date().isoformat()
        except ValueError:
            return None

    try:
        iso_value = f'{value[:-1]}+00:00' if value.endswith('Z') else value
        published = datetime.fromisoformat(iso_value)
    except ValueError:
        try:
            published = parsedate_to_datetime(value)
        except (ValueError, TypeError, OverflowError):
            return None
    return published.isoformat() if published.tzinfo is not None else None


def date_sort_key(value):
    stamp = datetime.fromisoformat(value)
    return stamp if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)


def make_brief(source, headline, url, published, summary='', updated=None):
    headline = plain_text(headline)
    url = article_url(source, url)
    published = normalize_date(published)
    if not (headline and url and published):
        return None

    brief = {
        'sourceId': source.id,
        'sourceName': source.name,
        'country': source.country,
        'headline': headline[:500],
        'sourceUrl': url,
        'sourcePublishedAt': published,
    }
    summary = plain_text(summary)
    if summary:
        brief['summary'] = summary[:1_800]
    updated = normalize_date(updated)
    if updated and date_sort_key(updated) > date_sort_key(published):
        brief['sourceUpdatedAt'] = updated
    return brief


def xml_field(element, *names):
    for child in element:
        if child.tag.rsplit('}', 1)[-1].lower() in names:
            return ''.join(child.itertext()).strip()
    return ''


def parse_feed_xml(contents):
    if b'<!DOCTYPE' in contents.upper():
        raise ValueError('Official feeds must not declare XML document types')
    return ET.fromstring(contents)


def parse_rss(source, contents):
    channel = parse_feed_xml(contents).find('channel')
    if channel is None:
        raise ValueError('Response does not contain an RSS channel')

    for item in channel.findall('item')[:MAX_FEED_ITEMS]:
        title = xml_field(item, 'title')
        summary = xml_field(item, 'description', 'encoded')
        published = xml_field(item, 'pubdate') or xml_field(item, 'date')

        # These publishers include the publication date in the entry text
        # rather than in a per-item date element.
        if source.id == 'fr-bofip-tax':
            match = re.search(r'\bpublié le (\d{2}/\d{2}/\d{4})\b', summary)
            published = published or (match.group(1) if match else None)
        elif source.id.startswith('pt-diario-republica'):
            match = re.search(r'\bSérie I{1,2} de (\d{4}-\d{2}-\d{2})\b', title)
            published = published or (match.group(1) if match else None)
            if source.id == 'pt-diario-republica-orders' and not re.search(
                r'\bIRS\b|retenção na fonte|tribut|segurança social|salári|'
                r'rendimentos|contribuiç|pensões', f'{title} {summary}', re.IGNORECASE
            ):
                continue

        yield make_brief(source, title, xml_field(item, 'link'), published, summary)


def govuk_published_at(url):
    path = urlsplit(url).path
    contents, _, _ = fetch(f'https://www.gov.uk/api/content{path}', MAX_FEED_BYTES)
    evidence = json.loads(contents)
    return evidence.get('first_published_at') if isinstance(evidence, dict) else None


def parse_atom(source, contents):
    atom = '{http://www.w3.org/2005/Atom}'
    root = parse_feed_xml(contents)
    if root.tag != f'{atom}feed':
        raise ValueError('Response does not contain an Atom feed')

    def convert(item):
        url = next(
            (link.get('href') for link in item.findall(f'{atom}link')
             if link.get('rel', 'alternate') == 'alternate'),
            None,
        )
        url = article_url(source, url)
        if not url:
            return None

        published = item.findtext(f'{atom}published')
        updated = item.findtext(f'{atom}updated')
        if not published:
            # GOV.UK search Atom exposes the last update, which can differ
            # from the date the document was originally published.
            try:
                published = govuk_published_at(url)
            except FETCH_ERRORS:
                return None

        return make_brief(source, item.findtext(f'{atom}title'), url, published,
                          item.findtext(f'{atom}summary'), updated)

    with ThreadPoolExecutor(max_workers=4) as executor:
        yield from executor.map(convert, root.findall(f'{atom}entry')[:MAX_BRIEFS_PER_SOURCE])


def parse_json(source, contents):
    feed = json.loads(contents)
    key = 'results' if source.format == 'federal-register' else 'items'
    if not isinstance(feed, dict) or not isinstance(feed.get(key), list):
        raise ValueError(f'Official JSON does not contain a {key} list')

    for item in feed[key][:MAX_FEED_ITEMS]:
        if not isinstance(item, dict):
            yield None
        elif source.format == 'federal-register':
            yield make_brief(source, item.get('title'), item.get('pdf_url'),
                             item.get('publication_date'), item.get('abstract'))
        else:
            eli = item.get('ELI')
            if not isinstance(eli, str) or not re.fullmatch(r'DU/\d{4}/\d+', eli):
                yield None
                continue
            original = next((doc['fileName'] for doc in item.get('texts', [])
                             if isinstance(doc, dict) and doc.get('type') == 'O'
                             and re.fullmatch(r'D\d+\.pdf', doc.get('fileName') or '')), None)
            if not original:
                yield None
                continue
            document = f'https://eli.gov.pl/api/acts/{eli}/text/O/{original}'
            yield make_brief(source, item.get('title'), document,
                             item.get('promulgation'), item.get('displayAddress'))


class IRSReleaseList(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows = []
        self.row_depth = 0
        self.href = ''
        self.link_open = False
        self.headline = []
        self.parts = []

    def handle_starttag(self, tag, attributes):
        attributes = dict(attributes)
        if tag == 'div':
            if self.row_depth:
                self.row_depth += 1
            elif 'views-row' in (attributes.get('class') or '').split():
                self.row_depth = 1
                self.href = ''
                self.headline = []
                self.parts = []
        elif tag == 'a' and self.row_depth and not self.href:
            self.href = attributes.get('href', '')
            self.link_open = True

    def handle_endtag(self, tag):
        if tag == 'a':
            self.link_open = False
        elif tag == 'div' and self.row_depth:
            self.row_depth -= 1
            if not self.row_depth and self.href:
                self.rows.append((self.href, ''.join(self.headline), ' '.join(self.parts)))

    def handle_data(self, data):
        if self.row_depth:
            self.parts.append(data)
            if self.link_open:
                self.headline.append(data)


def parse_irs(source, contents):
    parser = IRSReleaseList()
    parser.feed(contents.decode('utf-8', errors='replace'))
    parser.close()
    if not parser.rows:
        raise ValueError('IRS newsroom did not contain release rows')

    for url, title, text in parser.rows[:MAX_BRIEFS_PER_SOURCE]:
        match = re.search(r'\bIR-\d{4}-\d+,\s*([A-Za-z]+)\.?\s+(\d{1,2}),\s*(\d{4})\s+[—–-]', text)
        if not match:
            continue
        month, day, year = match.groups()
        try:
            published = datetime.strptime(f'{month[:3]} {day}, {year}', '%b %d, %Y').date()
        except ValueError:
            yield None
            continue
        yield make_brief(source, title, url, published.isoformat(), text[match.end():])


def fetch_source(source):
    contents, _, _ = fetch(source.url, MAX_FEED_BYTES)
    parsers = {
        'rss': parse_rss,
        'atom': parse_atom,
        'irs-html': parse_irs,
        'polish-eli': parse_json,
        'federal-register': parse_json,
    }
    entries = list(parsers[source.format](source, contents))
    briefs = [brief for brief in entries if brief is not None]
    skipped = len(entries) - len(briefs)
    if skipped:
        warn(f'{source.id}: skipped {skipped} entries without an official URL or publication date')
    if entries and not briefs:
        raise ValueError('Feed returned no entries with usable evidence')
    return briefs[:MAX_BRIEFS_PER_SOURCE]


def fetch_briefs(country):
    sources = [source for source in SOURCES if country in ('all', source.country)]
    if not sources:
        raise ValueError(f'Unknown country: {country}')

    briefs = {}
    succeeded = 0
    with ThreadPoolExecutor(max_workers=6) as executor:
        pending = [executor.submit(fetch_source, source) for source in sources]
        for source, future in zip(sources, pending):
            try:
                entries = future.result()
            except FETCH_ERRORS as error:
                warn(f'{source.id}: {error}')
                continue
            succeeded += 1
            for brief in entries:
                briefs.setdefault((brief['country'], brief['sourceUrl']), brief)

    if not succeeded:
        raise ValueError(f'All {len(sources)} selected sources failed')
    return sorted(briefs.values(), key=lambda item: (
        date_sort_key(item.get('sourceUpdatedAt', item['sourcePublishedAt'])), item['sourceUrl']
    ), reverse=True)


class EvidenceText(HTMLParser):
    VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
            'meta', 'param', 'source', 'track', 'wbr'}
    BLOCK = {'address', 'article', 'br', 'dd', 'div', 'dt', 'h1', 'h2', 'h3', 'h4',
             'h5', 'h6', 'li', 'p', 'section', 'td', 'th', 'tr'}
    EXCLUDED = {'aside', 'button', 'footer', 'form', 'header', 'nav', 'noscript',
                'script', 'style', 'svg', 'template'}
    CONTENT_IDS = {'content', 'content-start', 'main', 'main-content', 'maincontent',
                   'hauptinhalt', 'pgp-content', 'main-content-start'}

    def __init__(self, only_articles=False):
        super().__init__()
        self.only_articles = only_articles
        self.stack = []
        self.parts = []
        self.links = []
        self.base = ''

    def handle_starttag(self, tag, attributes):
        attributes = dict(attributes)
        if tag == 'base' and not self.base:
            self.base = attributes.get('href') or ''

        _, inside, excluded = self.stack[-1] if self.stack else (None, False, False)
        markers = f"{attributes.get('class', '')} {attributes.get('id', '')}"
        excluded = (
            excluded or tag in self.EXCLUDED or 'hidden' in attributes
            or attributes.get('aria-hidden') == 'true'
            or re.search(r'\b(?:aural|cookie|breadcrumb|navigation|social-share|page-footer|'
                         r'bmf-toolbox--socialmedia|block-bofip-search-block)\b',
                         markers, re.IGNORECASE) is not None
        )
        inside = inside or tag == 'article'
        if not self.only_articles:
            inside = (inside or tag == 'main' or attributes.get('role') == 'main'
                      or (attributes.get('id') or '').lower() in self.CONTENT_IDS)
        if inside and not excluded:
            if tag in self.BLOCK:
                self.parts.append('\n')
            if tag == 'a' and attributes.get('href'):
                self.links.append(attributes['href'])
        if tag not in self.VOID:
            self.stack.append((tag, inside, excluded))

    def handle_startendtag(self, tag, attributes):
        self.handle_starttag(tag, attributes)
        if tag not in self.VOID:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, -1, -1):
            current, inside, excluded = self.stack[index]
            if current == tag:
                if inside and not excluded and tag in self.BLOCK:
                    self.parts.append('\n')
                del self.stack[index:]
                break

    def handle_data(self, data):
        if self.stack and self.stack[-1][1] and not self.stack[-1][2]:
            self.parts.append(data)

    def text(self):
        return normalize_evidence(''.join(self.parts))


def normalize_evidence(text):
    return '\n'.join(line for line in (' '.join(line.split()) for line in text.splitlines()) if line)


def pypdf_text(contents):
    wheel = os.environ.get(PDF_WHEEL_ENV)
    if wheel:
        sys.path.insert(0, wheel)
    try:
        try:
            from pypdf import PdfReader
            from pypdf.errors import PdfReadError
        except ImportError as error:
            raise ValueError('The official evidence is a PDF and no PDF reader is available') from error

        try:
            reader = PdfReader(BytesIO(contents))
            remaining = MAX_EVIDENCE_CHARS
            pages = []
            for index in range(min(len(reader.pages), 4)):
                page = (reader.pages[index].extract_text() or '')[:remaining]
                pages.append(page)
                remaining -= len(page)
                if remaining == 0:
                    break
            return normalize_evidence('\n'.join(pages))
        except (PdfReadError, OSError, ValueError) as error:
            raise ValueError('Could not extract text from the official PDF') from error
    finally:
        if wheel:
            sys.path.remove(wheel)


def pdf_text(contents):
    executable = shutil.which('pdftotext')
    if executable is None:
        return pypdf_text(contents)
    with tempfile.TemporaryFile() as output:
        try:
            subprocess.run(
                [executable, '-f', '1', '-l', '4', '-layout', '-enc', 'UTF-8', '-', '-'],
                input=contents, stdout=output, stderr=subprocess.DEVNULL, check=True,
                timeout=TIMEOUT_SECONDS,
            )
        except (subprocess.SubprocessError, OSError) as error:
            raise ValueError('Could not extract text from the official PDF') from error
        output.seek(0)
        return normalize_evidence(output.read(MAX_EVIDENCE_CHARS * 4).decode('utf-8', 'replace'))


def read_evidence(brief):
    source = SOURCES_BY_ID.get(brief.get('sourceId'))
    if source is None or brief.get('country') != source.country:
        raise ValueError('The notice source and country must match the official registry')
    requested = brief.get('sourceUrl', '')
    url = article_url(source, requested)
    if not url or url != requested:
        raise ValueError('The notice URL is outside the configured official scope')

    contents, resolved_url, headers = fetch(url, MAX_EVIDENCE_BYTES)
    if not article_url(source, resolved_url):
        raise ValueError('Notice redirected outside the configured official scope')

    related_urls = []
    if contents.startswith(b'%PDF-'):
        text = pdf_text(contents)
    elif headers.get_content_type() in ('text/html', 'application/xhtml+xml'):
        parser = EvidenceText(only_articles=source.id == 'fr-bofip-tax')
        parser.feed(contents.decode(headers.get_content_charset() or 'utf-8', errors='replace'))
        parser.close()
        text = parser.text()
        base = urljoin(resolved_url, parser.base)
        if not official_url(base, urlsplit(resolved_url).hostname):
            base = resolved_url
        related_urls = list(dict.fromkeys(
            attachment for href in parser.links
            if (attachment := article_url(source, href, base))
            and urlsplit(attachment).path.lower().endswith('.pdf')
        ))[:2]

    else:
        raise ValueError('The official notice did not return HTML or a PDF')

    if len(text) < 80:
        raise ValueError('The official notice did not contain usable text')
    evidence = {'url': url, 'name': source.name, 'text': text[:MAX_EVIDENCE_CHARS]}
    if related_urls:
        evidence['relatedUrls'] = related_urls
    return evidence


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--country', choices=(*COUNTRIES, 'all'), default='DE')
    selection = parser.add_mutually_exclusive_group()
    selection.add_argument('--url', help='Select an exact notice URL from the feed')
    selection.add_argument('--match', help='Select notices containing a case-insensitive substring')
    selection.add_argument('--evidence-url', help='Read one allowlisted official notice page')
    args = parser.parse_args()

    try:
        if args.evidence_url:
            source = next((source for source in SOURCES if source.country == args.country
                           and article_url(source, args.evidence_url) == args.evidence_url), None)
            if source is None:
                raise ValueError('An allowlisted official notice URL and its country are required')
            result = read_evidence({
                'sourceId': source.id, 'country': source.country, 'sourceUrl': args.evidence_url,
            })
        else:
            result = fetch_briefs(args.country)
            if args.url:
                result = [brief for brief in result if brief['sourceUrl'] == args.url]
            elif args.match:
                substring = args.match.casefold()
                result = [brief for brief in result if any(
                    substring in brief.get(field, '').casefold()
                    for field in ('headline', 'sourceUrl', 'summary')
                )]
    except FETCH_ERRORS as error:
        parser.exit(1, f'Unable to read official tax news: {error}\n')

    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
