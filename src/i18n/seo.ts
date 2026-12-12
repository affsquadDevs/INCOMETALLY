import type { Metadata } from 'next';
import { locales, defaultLocale, type Locale } from '@/i18n/routing';
import { siteConfig } from '@/config/site';

const domain = siteConfig.domain;
const openGraphLocales: Record<string, string> = {
  en: 'en_US',
  pl: 'pl_PL',
  es: 'es_ES',
  pt: 'pt_PT',
  fr: 'fr_FR',
  it: 'it_IT',
  de: 'de_DE',
  uk: 'uk_UA',
  sv: 'sv_SE',
  cs: 'cs_CZ',
  el: 'el_GR',
};

/**
 * Build the absolute URL for a given locale and locale-independent path.
 *
 * English (the default locale) is served at the ROOT with no prefix; every
 * other locale lives under its `/{locale}` prefix. The home path ('/') is
 * special-cased so the default-locale home has a slash and other
 * locales are `${domain}/${locale}` (no trailing slash).
 *
 * @param locale ISO-639 locale code (must be one of `locales`).
 * @param path   Locale-independent path beginning with '/', e.g. '/', '/about-us'.
 */
export function localizedUrl(locale: string, path: string): string {
  if (locale === defaultLocale) {
    return `${domain}${path}`;
  }
  const suffix = path === '/' ? '' : path;
  return `${domain}/${locale}${suffix}`;
}

export interface Alternates {
  canonical: string;
  languages: Record<string, string>;
}

/**
 * Produce the canonical URL plus the full hreflang language map (including
 * `x-default`) for a page, given the active locale and its locale-independent
 * path. Intended to be spread into a page's `metadata.alternates`.
 *
 * @example
 *   alternates: buildAlternates(locale, '/about-us')
 */
export function buildAlternates(
  locale: string,
  path: string,
  availableLocales: readonly Locale[] = locales
): Alternates {
  const languages: Record<string, string> = {};
  for (const l of availableLocales) {
    languages[l] = localizedUrl(l, path);
  }
  languages['x-default'] = localizedUrl(defaultLocale, path);

  return {
    canonical: localizedUrl(locale, path),
    languages,
  };
}

export function buildPageSeo(
  locale: string,
  path: string,
  openGraph: NonNullable<Metadata['openGraph']>,
  availableLocales: readonly Locale[] = locales
): Pick<Metadata, 'alternates' | 'openGraph'> {
  const alternates = buildAlternates(locale, path, availableLocales);

  return {
    alternates,
    openGraph: {
      siteName: siteConfig.name,
      locale: openGraphLocales[locale] ?? openGraphLocales.en,
      url: alternates.canonical,
      images: [
        {
          url: localizedUrl(locale, '/opengraph-image'),
          width: 1200,
          height: 630,
          alt: siteConfig.name,
        },
      ],
      ...openGraph,
    },
  };
}
