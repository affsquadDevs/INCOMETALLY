import { createHash } from 'node:crypto';

/**
 * @param {{country: string, title: string, description: string, body: string,
 * publishedAt: string, sourcePublishedAt: string, effectiveDate: string | null,
 * status: string, sources: { name: string, url: string }[]}} article
 */
export function newsSourceHash(article) {
  const source = [
    article.country,
    article.title,
    article.description,
    article.body,
    article.publishedAt,
    article.sourcePublishedAt,
    article.effectiveDate,
    article.status,
    article.sources.map(({ name, url }) => [name, url]),
  ];
  return createHash('sha256').update(JSON.stringify(source)).digest('hex');
}
