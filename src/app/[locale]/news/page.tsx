import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { defaultLocale, locales } from '@/i18n/routing';
import { buildPageSeo } from '@/i18n/seo';
import { getNewsArchiveLocales, getNewsArticles } from '@/data/news';
import { getLocalizedCountry } from '@/lib/content';
import { formatNewsDate } from './news-format';

const path = '/news';

interface PageProps {
  params: Promise<{ locale: string }>;
}

async function getArchiveForPage(params: PageProps['params']) {
  const { locale } = await params;
  if (!hasLocale(locales, locale)) notFound();
  const articles = getNewsArticles(locale);
  if (locale !== defaultLocale && articles.length === 0) redirect(path);
  return { locale, articles };
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await getArchiveForPage(params);
  const t = await getTranslations({ locale, namespace: 'news' });
  const title = t('title');
  const description = t('description');

  return {
    title,
    description,
    ...buildPageSeo(locale, path, { type: 'website', title, description }, getNewsArchiveLocales()),
  };
}

export default async function NewsPage({ params }: PageProps) {
  const { locale, articles } = await getArchiveForPage(params);
  setRequestLocale(locale);
  const t = await getTranslations('news');

  return (
    <div className="min-h-screen pt-16">
      <div className="mx-auto max-w-4xl px-6 py-12 md:py-16 lg:px-12">
        <header className="mb-10">
          <h1 className="mb-4 text-4xl text-black md:text-5xl">{t('title')}</h1>
          <p className="max-w-2xl text-lg leading-relaxed text-black/70">{t('description')}</p>
        </header>

        {articles.length > 0 ? (
          <ol className="space-y-4">
            {articles.map((article) => (
              <li key={article.slug}>
                <article className="rounded-lg border border-black/10 bg-white p-5 sm:p-6">
                  <p className="mb-2 text-sm text-black/70">
                    {getLocalizedCountry(article.country, locale)?.displayName}
                    <span aria-hidden="true"> · </span>
                    <span className="sr-only">, </span>
                    {t(`status.${article.status}`)}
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
                      {t('published')}{' '}
                      <time dateTime={article.publishedAt}>
                        {formatNewsDate(article.publishedAt, locale)}
                      </time>
                    </span>
                    {article.effectiveDate && (
                      <span>
                        {t('effective')}{' '}
                        <time dateTime={article.effectiveDate}>
                          {formatNewsDate(article.effectiveDate, locale)}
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
            {t('empty')}
          </p>
        )}
      </div>
    </div>
  );
}
