#!/usr/bin/env python3
"""Read official tax news and print source briefs as JSON."""

import argparse
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
import json
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET


RSS_FEEDS = {
    'DE': 'https://www.bundesfinanzministerium.de/SiteGlobals/Functions/RSSFeed/DE/Steuern/RSSSteuern.xml',
}
TIMEOUT_SECONDS = 15
MAX_FEED_BYTES = 1_000_000


class PlainText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []

    def handle_data(self, data):
        self.parts.append(data)


def plain_text(text):
    parser = PlainText()
    parser.feed(text)
    parser.close()
    return ' '.join(' '.join(parser.parts).split())


def official_url(url, host):
    parts = urlsplit(url)
    return (
        parts.scheme == 'https'
        and parts.netloc.lower().removeprefix('www.') == host.removeprefix('www.')
    )


def fetch_briefs(country):
    feed_url = RSS_FEEDS[country]
    host = urlsplit(feed_url).netloc
    request = Request(feed_url, headers={'User-Agent': 'IncomeTally tax-news reader/1.0'})
    with urlopen(request, timeout=TIMEOUT_SECONDS) as response:
        if not official_url(response.geturl(), host):
            raise ValueError('Feed redirected away from the official HTTPS domain')
        contents = response.read(MAX_FEED_BYTES + 1)
    if len(contents) > MAX_FEED_BYTES:
        raise ValueError('Feed exceeded the response size limit')

    channel = ET.fromstring(contents).find('channel')
    if channel is None:
        raise ValueError('Response does not contain an RSS channel')

    briefs = []
    for item in channel.findall('item'):
        headline = plain_text(item.findtext('title', ''))
        source_url = item.findtext('link', '').strip()
        published = item.findtext('pubDate', '').strip()
        if not (headline and official_url(source_url, host) and published):
            continue

        published_at = parsedate_to_datetime(published)
        if published_at.tzinfo is None:
            raise ValueError(f'Publication date is missing a timezone: {published}')

        brief = {
            'country': country,
            'headline': headline,
            'sourceUrl': source_url,
            'sourcePublishedAt': published_at.isoformat(),
        }
        summary = plain_text(item.findtext('description', ''))
        if summary:
            brief['summary'] = summary
        briefs.append(brief)

    return briefs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--country', choices=RSS_FEEDS, default='DE')
    selection = parser.add_mutually_exclusive_group()
    selection.add_argument('--url', help='Select an exact notice URL from the feed')
    selection.add_argument('--match', help='Select notices containing a case-insensitive substring')
    args = parser.parse_args()

    try:
        briefs = fetch_briefs(args.country)
    except (OSError, ValueError, ET.ParseError) as error:
        parser.exit(1, f'Unable to read the {args.country} tax news feed: {error}\n')

    if args.url:
        briefs = [brief for brief in briefs if brief['sourceUrl'] == args.url]
    elif args.match:
        substring = args.match.casefold()
        briefs = [
            brief for brief in briefs
            if any(
                substring in brief.get(field, '').casefold()
                for field in ('headline', 'sourceUrl', 'summary')
            )
        ]

    print(json.dumps(briefs, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
