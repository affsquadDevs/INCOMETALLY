"""Focused offline checks for the official tax-news collector."""

from email.message import Message
from io import BytesIO, StringIO
from pathlib import Path
import runpy
import sys
import types
import unittest
from unittest.mock import patch
from urllib.request import Request


collector = runpy.run_path(str(Path(__file__).with_name('fetch-tax-news.py')))
sources = collector['SOURCES_BY_ID']
globals_of_collector = collector['fetch_briefs'].__globals__


class CollectorTests(unittest.TestCase):
    def test_registry_covers_all_supported_countries(self):
        self.assertEqual(set(collector['COUNTRIES']), {'US', 'UK', 'DE', 'PL', 'FR', 'ES', 'IT', 'SE', 'PT'})
        self.assertEqual(len(sources), len(collector['SOURCES']))

    def test_rejects_official_lookalike_links_and_redirects(self):
        article_url = collector['article_url']
        source = sources['us-irs-newsroom']
        self.assertEqual(article_url(source, '/newsroom/example#footer'), 'https://www.irs.gov/newsroom/example')
        for url in (
            'https://irs.gov.example.com/newsroom/example',
            'https://www.irs.gov@elsewhere.example/newsroom/example',
            'https://www.irs.gov:443/newsroom/example',
            'http://www.irs.gov/newsroom/example',
            'https://www.irs.gov/pub/example',
            'https://[malformed',
        ):
            with self.subTest(url=url):
                self.assertIsNone(article_url(source, url))
        self.assertEqual(
            article_url(sources['se-skatteverket-news'], 'http://skatteverket.se/omoss/example'),
            'https://skatteverket.se/omoss/example',
        )
        redirects = collector['OfficialRedirects']('www.irs.gov')
        request = Request(source.url)
        with self.assertRaisesRegex(ValueError, 'Redirect left'):
            redirects.redirect_request(request, None, 302, '', Message(), 'https://example.com/next')
        self.assertEqual(
            redirects.redirect_request(request, None, 302, '', Message(), 'https://irs.gov/newsroom/example').full_url,
            'https://irs.gov/newsroom/example',
        )

    def test_normalizes_source_dates_without_inventing_a_time(self):
        parse = collector['parse_rss']
        fixtures = (
            ('fr-bofip-tax', 'https://bofip.impots.gouv.fr/bofip/example', 'Fiscal update',
             'Notice publié le 09/12/2026', None, '2026-12-09'),
            ('pt-diario-republica', 'https://files.diariodarepublica.pt/1s/example.pdf',
             'Diário da República, Série I de 2026-12-11', 'Notice', None, '2026-12-11'),
            ('it-inps-news', 'https://www.inps.it/it/it/inps-comunica/notizie/example',
             'Payroll guidance', 'Notice', '<pubdate>11/12/2026</pubdate>', '2026-12-11'),
            ('de-bmf-tax', 'https://www.bundesfinanzministerium.de/Content/notice.html',
             'Lohnsteuer', 'Notice', '<pubDate>Fri, 04 Dec 2026 08:59:45 +0100</pubDate>',
             '2026-12-04T08:59:45+01:00'),
        )
        for source_id, url, title, summary, date_xml, expected in fixtures:
            with self.subTest(source_id=source_id):
                feed = (
                    f'<rss><channel><item><title>{title}</title><link>{url}</link>'
                    f'<description>{summary}</description>{date_xml or ""}</item></channel></rss>'
                ).encode()
                brief, = parse(sources[source_id], feed)
                self.assertEqual(brief['sourcePublishedAt'], expected)
                self.assertEqual(brief['sourceId'], source_id)

        self.assertIsNone(collector['normalize_date']('2026-12-11T12:34:00'))
        self.assertIsNone(collector['normalize_date']('31/02/2026'))
        with self.assertRaisesRegex(ValueError, 'document types'):
            list(parse(sources['de-bmf-tax'], b'<!DOCTYPE rss><rss><channel /></rss>'))

    def test_atom_update_does_not_replace_first_publication(self):
        feed = b'''<feed xmlns="http://www.w3.org/2005/Atom"><entry>
          <title>Employer rates</title><link href="https://www.gov.uk/government/news/example"/>
          <updated>2026-12-11T10:00:00Z</updated><summary>Updated guidance</summary>
        </entry></feed>'''
        with patch.dict(globals_of_collector, {'govuk_published_at': lambda url: '2026-10-12T10:00:00Z'}):
            brief, = collector['parse_atom'](sources['uk-govuk-tax-news'], feed)
        self.assertEqual(brief['sourcePublishedAt'], '2026-10-12T10:00:00+00:00')
        self.assertEqual(brief['sourceUpdatedAt'], '2026-12-11T10:00:00+00:00')

    def test_keeps_healthy_official_sources_and_reports_total_failure(self):
        def one_available(source):
            if source.id == 'de-bmas-news':
                raise TimeoutError('example timeout')
            return [{
                'country': 'DE',
                'sourceUrl': 'https://www.bundesfinanzministerium.de/Content/example',
                'sourcePublishedAt': '2026-12-04',
            }]

        warnings = StringIO()
        with patch.dict(globals_of_collector, {'fetch_source': one_available}), patch('sys.stderr', warnings):
            self.assertEqual(len(collector['fetch_briefs']('DE')), 1)
        self.assertIn('de-bmas-news: example timeout', warnings.getvalue())

        def all_unavailable(source):
            raise TimeoutError('example timeout')

        with patch.dict(globals_of_collector, {'fetch_source': all_unavailable}), patch('sys.stderr', StringIO()):
            with self.assertRaisesRegex(ValueError, 'All 2 selected sources failed'):
                collector['fetch_briefs']('DE')

    def test_evidence_keeps_official_article_and_bounded_attachment_links(self):
        source = sources['es-aeat-news']
        url = 'https://sede.agenciatributaria.gob.es/Sede/todas-noticias/example'
        text = 'The official tax authority published a new instruction for this payroll period.'
        html = f'''<html><body><main>
          <nav>Navigation items</nav><div class="cookie-banner">Cookie choices</div>
          <p>{text}</p><script>do not extract this</script>
          <a href="/Sede/first.pdf">Official attachment</a>
          <a href="https://outside.example/Sede/invalid.pdf">Other site</a>
          <a href="/Sede/second.pdf">Official attachment</a>
          <a href="/Sede/third.pdf">Official attachment</a>
          <footer>Footer links</footer>
        </main></body></html>'''.encode()
        headers = Message()
        headers['Content-Type'] = 'text/html; charset=utf-8'
        params = {'sourceId': source.id, 'country': source.country, 'sourceUrl': url}
        with patch.dict(globals_of_collector, {'fetch': lambda u, limit: (html, u, headers)}):
            evidence = collector['read_evidence'](params)
        self.assertEqual(evidence['url'], url)
        self.assertIn(text, evidence['text'])
        for boilerplate in ('Navigation items', 'Cookie choices', 'do not extract this', 'Footer links'):
            self.assertNotIn(boilerplate, evidence['text'])
        self.assertEqual(evidence['relatedUrls'], [
            'https://sede.agenciatributaria.gob.es/Sede/first.pdf',
            'https://sede.agenciatributaria.gob.es/Sede/second.pdf',
        ])

    def test_optional_pdf_wheel_limits_pages_and_text(self):
        extracted = []
        wheel = '/path/to/pinned/pypdf.whl'

        class Page:
            def __init__(self, number):
                self.number = number

            def extract_text(self):
                extracted.append(self.number)
                return f'Official page {self.number}'

        pypdf = types.ModuleType('pypdf')
        errors = types.ModuleType('pypdf.errors')
        errors.PdfReadError = type('PdfReadError', (Exception,), {})

        def pdf_reader(stream):
            self.assertIsInstance(stream, BytesIO)
            self.assertIn(wheel, sys.path)
            return types.SimpleNamespace(pages=[Page(i) for i in range(10)])

        pypdf.PdfReader = pdf_reader
        with patch('shutil.which', return_value=None), patch.dict(sys.modules, {'pypdf': pypdf, 'pypdf.errors': errors}):
            with patch.dict('os.environ', {collector['PDF_WHEEL_ENV']: wheel}):
                self.assertIn('Official page 3', collector['pdf_text'](b'%PDF-test'))
        self.assertEqual(extracted, [0, 1, 2, 3])
        self.assertNotIn(wheel, sys.path)


if __name__ == '__main__':
    unittest.main()
