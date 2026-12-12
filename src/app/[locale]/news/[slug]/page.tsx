import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Link } from '@/i18n/navigation';
import { locales } from '@/i18n/routing';
import { buildPageSeo, localizedUrl } from '@/i18n/seo';
import { siteConfig } from '@/config/site';
import { getNewsArticle, getNewsArticleLocales, getNewsArticles } from '@/data/news';
import { getLocalizedCountry } from '@/lib/content';
import { generateBreadcrumbJsonLd } from '@/lib/seo/breadcrumbs';
import { serializeJsonLd } from '@/lib/seo/json-ld';
import { formatNewsDate } from '../news-format';

interface PageProps {
  params: Promise<{ locale: string; slug: string }>;
}

export function generateStaticParams() {
  return getNewsArticles().flatMap(({ slug }) =>
    getNewsArticleLocales(slug).map((locale) => ({ locale, slug }))
  );
}

async function getArticleForPage(params: PageProps['params']) {
  const { locale, slug } = await params;
  if (!hasLocale(locales, locale) || !getNewsArticle(slug)) notFound();

  const path = `/news/${slug}`;
  const article = getNewsArticle(slug, locale);
  if (!article) redirect(path);

  return { article, locale, path };
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { article, locale, path } = await getArticleForPage(params);
  const t = await getTranslations({ locale, namespace: 'news' });
  const authorUrl = localizedUrl(locale, '/about-us');

  return {
    title: article.title,
    description: article.description,
    authors: [{ name: siteConfig.name, url: authorUrl }],
    ...buildPageSeo(
      locale,
      path,
      {
        type: 'article',
        title: article.title,
        description: article.description,
        publishedTime: article.publishedAt,
        authors: [authorUrl],
        section: t('title'),
      },
      getNewsArticleLocales(article.slug)
    ),
    twitter: {
      card: 'summary_large_image',
      title: article.title,
      description: article.description,
      images: [localizedUrl(locale, '/opengraph-image')],
    },
  };
}

export default async function NewsArticlePage({ params }: PageProps) {
  const { article, locale, path } = await getArticleForPage(params);
  setRequestLocale(locale);
  const [t, footer] = await Promise.all([getTranslations('news'), getTranslations('footer')]);

  const country = getLocalizedCountry(article.country, locale)!;
  const url = localizedUrl(locale, path);
  const organizationId = `${siteConfig.domain}/#organization`;
  const newsArticleSchema = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    '@id': `${url}#article`,
    url,
    headline: article.title,
    description: article.description,
    datePublished: article.publishedAt,
    inLanguage: locale,
    articleSection: t('title'),
    spatialCoverage: { '@type': 'Country', name: country.displayName },
    author: {
      '@type': 'Organization',
      '@id': organizationId,
      name: siteConfig.name,
      url: siteConfig.domain,
    },
    publisher: { '@id': organizationId },
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    citation: article.sources.map((source) => ({
      '@type': 'CreativeWork',
      name: source.name,
      url: source.url,
    })),
  };

  const breadcrumbs = [
    { name: footer('home'), url: localizedUrl(locale, '/') },
    { name: t('title'), url: localizedUrl(locale, '/news') },
    { name: article.title, url },
  ];

  return (
    <div className="min-h-screen pt-16">
      <script
        id="newsarticle-jsonld"
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(newsArticleSchema) }}
      />
      <script
        id="breadcrumb-jsonld"
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: generateBreadcrumbJsonLd(breadcrumbs) }}
      />
      <div className="mx-auto max-w-4xl px-6 py-10 md:py-16 lg:px-12">
        <nav aria-label={t('breadcrumb')} className="mb-6 text-sm text-black/70">
          <ol className="flex items-center gap-2">
            <li>
              <Link href="/" className="hover:underline">
                {footer('home')}
              </Link>
            </li>
            <li aria-hidden="true">/</li>
            <li>
              <Link href="/news" className="hover:underline">
                {t('title')}
              </Link>
            </li>
            <li aria-current="page" className="sr-only">
              {article.title}
            </li>
          </ol>
        </nav>
        <article>
          <header className="mb-8">
            <p className="mb-3 text-sm text-black/70">
              {country.displayName}
              <span aria-hidden="true"> · </span>
              <span className="sr-only">, </span>
              {t(`status.${article.status}`)}
            </p>
            <h1 className="mb-4 text-4xl leading-tight text-black md:text-5xl">{article.title}</h1>
            <p className="mb-4 max-w-3xl text-lg leading-relaxed text-black/70">
              {article.description}
            </p>
            <p className="mb-5 text-sm text-black/70">
              {t.rich('byline', {
                author: (children) => (
                  <Link href="/about-us" className="underline underline-offset-2 hover:text-black">
                    {children}
                  </Link>
                ),
                name: siteConfig.name,
              })}
            </p>
            <dl className="grid gap-3 border-y border-black/10 py-4 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-black/70">{t('published')}</dt>
                <dd>
                  <time dateTime={article.publishedAt}>
                    {formatNewsDate(article.publishedAt, locale)}
                  </time>
                </dd>
              </div>
              <div>
                <dt className="text-black/70">{t('sourcePublished')}</dt>
                <dd>
                  <time dateTime={article.sourcePublishedAt}>
                    {formatNewsDate(article.sourcePublishedAt, locale)}
                  </time>
                </dd>
              </div>
              {article.effectiveDate && (
                <div>
                  <dt className="text-black/70">{t('effective')}</dt>
                  <dd>
                    <time dateTime={article.effectiveDate}>
                      {formatNewsDate(article.effectiveDate, locale)}
                    </time>
                  </dd>
                </div>
              )}
            </dl>
          </header>

          <div className="rounded-lg border border-black/10 bg-white p-5 sm:p-8">
            <div className="prose max-w-none break-words md:prose-lg prose-a:text-[#0052CC]">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{ h1: ({ children }) => <h2>{children}</h2> }}
              >
                {article.body}
              </ReactMarkdown>
            </div>
            <section
              aria-labelledby="official-sources"
              className="mt-8 border-t border-black/10 pt-6"
            >
              <h2 id="official-sources" className="mb-3 text-xl">
                {t('officialSources')}
              </h2>
              <ul className="list-disc space-y-2 pl-5 text-sm">
                {article.sources.map((source) => (
                  <li key={source.url}>
                    <a
                      href={source.url}
                      className="break-words text-[#0052CC] underline underline-offset-2 hover:text-black"
                    >
                      {source.name}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <Link
            href={`/salary-calculator/${country.code.toLowerCase()}`}
            className="mt-8 inline-block rounded-md border border-black/20 px-4 py-3 text-sm hover:bg-black hover:text-white"
          >
            {t('calculator', { country: country.displayName })} <span aria-hidden="true">→</span>
          </Link>
        </article>
      </div>
    </div>
  );
}
