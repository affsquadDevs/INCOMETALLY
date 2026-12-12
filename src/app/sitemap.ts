import { MetadataRoute } from 'next';
import { getAllCountryCodes } from '@/lib/countries';
import { guides } from '@/data/guides';
import { getNewsArchiveLocales, getNewsArticleLocales, getNewsArticles } from '@/data/news';
import { getLocalizedGuideBySlug } from '@/lib/content';
import { buildAlternates } from '@/i18n/seo';
import { defaultLocale, locales } from '@/i18n/routing';

type ChangeFrequency = MetadataRoute.Sitemap[number]['changeFrequency'];

/**
 * A single indexable path (locale-independent, beginning with '/') plus its
 * sitemap properties. Every locale is emitted with its own URL and the full
 * hreflang map.
 */
interface Route {
  path: string;
  changeFrequency: ChangeFrequency;
  priority: number;
  guideSlug?: string;
}

export default function sitemap(): MetadataRoute.Sitemap {
  const countries = getAllCountryCodes();

  const routes: Route[] = [
    { path: '/', changeFrequency: 'weekly', priority: 1 },
    { path: '/salary-calculator', changeFrequency: 'weekly', priority: 0.9 },
    { path: '/hourly-to-salary', changeFrequency: 'monthly', priority: 0.8 },
    { path: '/net-salary-calculator', changeFrequency: 'monthly', priority: 0.7 },
    { path: '/calculator', changeFrequency: 'monthly', priority: 0.8 },
    { path: '/guides', changeFrequency: 'weekly', priority: 0.8 },
    { path: '/about-us', changeFrequency: 'monthly', priority: 0.7 },
    { path: '/contact', changeFrequency: 'monthly', priority: 0.6 },
    { path: '/privacy', changeFrequency: 'yearly', priority: 0.5 },
    { path: '/terms', changeFrequency: 'yearly', priority: 0.5 },
    // Country calculator pages
    ...countries.map(
      (code): Route => ({
        path: `/salary-calculator/${code.toLowerCase()}`,
        changeFrequency: 'monthly',
        priority: 0.9,
      })
    ),
    // Guide pages
    ...guides.map(
      ({ slug }): Route => ({
        path: `/guides/${slug}`,
        changeFrequency: 'monthly',
        priority: 0.7,
        guideSlug: slug,
      })
    ),
  ];

  // Emit one <url> entry per (path × locale) so every localized URL is its own
  // <loc>, each carrying the full hreflang alternate set (incl. x-default).
  const localizedRoutes = routes.flatMap(({ path, changeFrequency, priority, guideSlug }) => {
    const { languages } = buildAlternates('en', path);
    return locales.map((locale) => {
      const guide = guideSlug ? getLocalizedGuideBySlug(guideSlug, locale) : undefined;
      return {
        url: languages[locale],
        lastModified: guide?.updated ?? guide?.date,
        changeFrequency,
        priority,
        alternates: { languages },
      };
    });
  });

  const archiveLocales = getNewsArchiveLocales();
  const archiveAlternates = buildAlternates(defaultLocale, '/news', archiveLocales);
  return [
    ...localizedRoutes,
    ...archiveLocales.map((locale) => ({
      url: archiveAlternates.languages[locale],
      lastModified: getNewsArticles(locale)[0]?.publishedAt,
      alternates: { languages: archiveAlternates.languages },
    })),
    ...getNewsArticles().flatMap(({ slug, publishedAt }) => {
      const articleLocales = getNewsArticleLocales(slug);
      const { languages } = buildAlternates(defaultLocale, `/news/${slug}`, articleLocales);
      return articleLocales.map((locale) => ({
        url: languages[locale],
        lastModified: publishedAt,
        alternates: { languages },
      }));
    }),
  ];
}
