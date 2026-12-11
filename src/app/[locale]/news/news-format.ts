import type { NewsArticle } from '@/data/news';

export const newsTitle = 'Tax News';
export const newsDescription =
  'Income tax and payroll updates from official sources, with publication dates and when changes take effect.';

export const newsStatusLabels: Record<NewsArticle['status'], string> = {
  announcement: 'Announcement',
  guidance: 'Official guidance',
  enacted: 'Enacted',
};

const dateFormat = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'long',
  timeZone: 'UTC',
});

const monthFormat = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});

export function formatNewsDate(date: string): string {
  const formatter = date.length === 7 ? monthFormat : dateFormat;
  return formatter.format(new Date(date));
}
