import { z } from 'zod';
import articles from '@/content/news.json';
import { getAllCountryCodes } from '@/lib/countries';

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

const publishedArticles = z.array(newsArticleSchema).parse(articles);
const articlesBySlug = new Map(publishedArticles.map((article) => [article.slug, article]));

if (articlesBySlug.size !== publishedArticles.length) {
  throw new Error('News article slugs must be unique.');
}

export function getNewsArticles(): NewsArticle[] {
  return [...publishedArticles].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

export function getNewsArticle(slug: string): NewsArticle | undefined {
  return articlesBySlug.get(slug);
}
