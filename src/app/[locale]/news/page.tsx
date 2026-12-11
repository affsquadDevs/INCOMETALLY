import type { Metadata } from 'next';
import { permanentRedirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { defaultLocale } from '@/i18n/routing';
import { buildPageSeo, localizedUrl } from '@/i18n/seo';
import { getNewsArticles } from '@/data/news';
import { countries } from '@/lib/countries';
import { formatNewsDate, newsDescription, newsStatusLabels, newsTitle } from './news-format';

const path = '/news';

const { openGraph } = buildPageSeo(defaultLocale, path, {
  type: 'website',
  title: newsTitle,
  description: newsDescription,
});

export const metadata: Metadata = {
  title: newsTitle,
  description: newsDescription,
  alternates: { canonical: localizedUrl(defaultLocale, path) },
  openGraph,
};

export default async function NewsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (locale !== defaultLocale) permanentRedirect(path);
  setRequestLocale(locale);

  const articles = getNewsArticles();

  return (
    <div className="min-h-screen pt-16">
      <div className="mx-auto max-w-4xl px-6 py-12 md:py-16 lg:px-12">
        <header className="mb-10">
          <h1 className="mb-4 text-4xl text-black md:text-5xl">{newsTitle}</h1>
          <p className="max-w-2xl text-lg leading-relaxed text-black/70">{newsDescription}</p>
        </header>

        {articles.length > 0 ? (
          <ol className="space-y-4">
            {articles.map((article) => (
              <li key={article.slug}>
                <article className="rounded-lg border border-black/10 bg-white p-5 sm:p-6">
                  <p className="mb-2 text-sm text-black/70">
                    {countries[article.country].name}
                    <span aria-hidden="true"> · </span>
                    <span className="sr-only">, </span>
                    {newsStatusLabels[article.status]}
                  </p>
                  <h2 className="mb-2 text-xl leading-snug text-black md:text-2xl">
                    <Link
                      className="hover:text-[#0052CC] hover:underline"
                      href={`/news/${article.slug}`}
                    >
                      {article.title}
                    </Link>
                  </h2>
                  <p className="mb-4 leading-relaxed text-black/70">{article.description}</p>
                  <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-black/70">
                    <span>
                      Published{' '}
                      <time dateTime={article.publishedAt}>
                        {formatNewsDate(article.publishedAt)}
                      </time>
                    </span>
                    {article.effectiveDate && (
                      <span>
                        Effective{' '}
                        <time dateTime={article.effectiveDate}>
                          {formatNewsDate(article.effectiveDate)}
                        </time>
                      </span>
                    )}
                  </p>
                </article>
              </li>
            ))}
          </ol>
        ) : (
          <p className="rounded-lg border border-black/10 bg-white p-6 text-black/70">
            Tax updates will appear here when published.
          </p>
        )}
      </div>
    </div>
  );
}
