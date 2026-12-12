import { z } from 'zod';
import articles from '@/content/news.json';
import translationCatalog from '@/content/news-translations.json';
import { defaultLocale, locales, type Locale } from '@/i18n/routing';
import { getAllCountryCodes } from '@/lib/countries';
import { newsSourceHash } from '@/lib/news-translation-source.mjs';

const sourceSchema = z.strictObject({
  name: z.string().trim().min(1),
  url: z.url({ protocol: /^https$/ }),
});

const newsArticleSchema = z.strictObject({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  country: z.enum(getAllCountryCodes()),
  title: z.string().trim().min(1).max(110),
  description: z.string().trim().min(1),
  body: z.string().trim().min(1),
  publishedAt: z.iso.datetime(),
  sourcePublishedAt: z.iso.date(),
  effectiveDate: z.union([z.iso.date(), z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)]).nullable(),
  status: z.enum(['announcement', 'guidance', 'enacted']),
  sources: z.array(sourceSchema).min(1),
});

export type NewsArticle = z.infer<typeof newsArticleSchema>;

const newsTranslationSchema = z.strictObject({
  title: z.string().trim().min(1).max(150),
  description: z.string().trim().min(1).max(420),
  body: z.string().trim().min(1).max(20_000),
});

const translationEntrySchema = z.strictObject({
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
  translations: z.record(z.string(), z.unknown()),
});

const publishedArticles = z
  .array(newsArticleSchema)
  .parse(articles)
  .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
const articlesBySlug = new Map(publishedArticles.map((article) => [article.slug, article]));

if (articlesBySlug.size !== publishedArticles.length) {
  throw new Error('News article slugs must be unique.');
}

const translationEntries: Record<string, unknown> = translationCatalog;
const translatedArticles = new Map<Locale, Map<string, NewsArticle>>();

for (const original of articles) {
  const entry = translationEntrySchema.safeParse(translationEntries[original.slug]);
  if (!entry.success || entry.data.sourceHash !== newsSourceHash(original)) continue;

  const article = articlesBySlug.get(original.slug)!;
  for (const locale of locales) {
    if (locale === defaultLocale) continue;
    const translation = newsTranslationSchema.safeParse(entry.data.translations[locale]);
    if (!translation.success) continue;

    const localized = translatedArticles.get(locale) ?? new Map<string, NewsArticle>();
    localized.set(article.slug, { ...article, ...translation.data });
    translatedArticles.set(locale, localized);
  }
}

export function getNewsArticles(locale: Locale = defaultLocale): NewsArticle[] {
  if (locale === defaultLocale) return [...publishedArticles];

  const localized = translatedArticles.get(locale);
  return localized
    ? publishedArticles.flatMap(({ slug }) => {
        const article = localized.get(slug);
        return article ? [article] : [];
      })
    : [];
}

export function getNewsArticle(
  slug: string,
  locale: Locale = defaultLocale
): NewsArticle | undefined {
  return locale === defaultLocale
    ? articlesBySlug.get(slug)
    : translatedArticles.get(locale)?.get(slug);
}

export function getNewsArticleLocales(slug: string): Locale[] {
  return locales.filter((locale) => getNewsArticle(slug, locale));
}

export function getNewsArchiveLocales(): Locale[] {
  return locales.filter((locale) => locale === defaultLocale || translatedArticles.has(locale));
}
