import { defaultLocale, type Locale } from '@/i18n/routing';

export function formatNewsDate(date: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === defaultLocale ? 'en-US' : locale, {
    timeZone: 'UTC',
    ...(date.length === 7 ? { year: 'numeric', month: 'long' } : { dateStyle: 'long' }),
  }).format(new Date(date));
}
