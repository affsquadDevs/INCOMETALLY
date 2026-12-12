import { getNewsArchiveLocales, getNewsArticles } from '@/data/news';
import { defaultLocale, localeNames } from '@/i18n/routing';
import { localizedUrl } from '@/i18n/seo';
import { countries, getAllCountryCodes } from '@/lib/countries';

export const dynamic = 'force-static';

function link(label: string, url: string): string {
  const escapedLabel = label.replace(/[\\[\]]/g, '\\$&');
  const escapedUrl = url.replaceAll('(', '%28').replaceAll(')', '%29');
  return `- [${escapedLabel}](${escapedUrl})`;
}

export function GET(): Response {
  const url = (path: string) => localizedUrl(defaultLocale, path);
  const recent = getNewsArticles().slice(0, 5);
  const articles = recent.map((article) => {
    const details = [
      countries[article.country].name,
      `source published ${article.sourcePublishedAt}`,
      `IncomeTally published ${article.publishedAt.slice(0, 10)} UTC`,
      `status ${article.status}`,
    ];
    if (article.effectiveDate) details.push(`effective ${article.effectiveDate}`);
    return `${link(article.title, url(`/news/${article.slug}`))}: ${details.join(', ')}.`;
  });
  const citedSources = recent.flatMap(({ sources }) =>
    sources.map(({ url, name }) => [url, name] as const)
  );
  const officialLinks = Array.from(new Map(citedSources), ([url, name]) => link(name, url));
  const newsArchives = [
    link('Tax News and the latest official updates', url('/news')),
    ...getNewsArchiveLocales()
      .filter((locale) => locale !== defaultLocale)
      .map((locale) => link(localeNames[locale], localizedUrl(locale, '/news'))),
  ];
  const calculators = [
    link('Salary calculator hub', url('/salary-calculator')),
    ...getAllCountryCodes().map((code) =>
      link(countries[code].name, url(`/salary-calculator/${code.toLowerCase()}`))
    ),
  ];

  const text = [
    '# IncomeTally',
    '> IncomeTally provides salary and take-home pay estimates, tax guides, and tax and payroll news based on official sources.',
    'Tax News checks official government and tax authority feeds every 10 minutes for the nine countries below. Each published article links to the original notice and identifies the authority’s publication date, legal status, and effective date when established. Recent articles below link to the English originals. The linked local-language archives list articles with translations.',
    'For time-sensitive answers, check the linked authority for revisions and distinguish its publication date, the rule’s effective date, and IncomeTally’s article date. For calculations, select the applicable tax year and jurisdiction on the country calculator. Each calculator lists the official sources for its estimates. News publication and calculator updates follow separate schedules.',
    `## Tax News\n\n${newsArchives.join('\n')}`,
    ...(articles.length ? [`## Recent articles\n\n${articles.join('\n')}`] : []),
    ...(officialLinks.length
      ? [`## Official sources for recent articles\n\n${officialLinks.join('\n')}`]
      : []),
    `## Country calculators and data sources\n\n${calculators.join('\n')}`,
    `## Reference\n\n${[
      link('Tax and salary guides', url('/guides')),
      link('About IncomeTally and its editorial standards', url('/about-us')),
      link('Sitemap', url('/sitemap.xml')),
    ].join('\n')}`,
  ].join('\n\n');

  return new Response(`${text}\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
