import { ImageResponse } from 'next/og';
import { getTranslations } from 'next-intl/server';

// Site-wide Open Graph / social share image (1200x630)
export const alt = 'Income Tally';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function OpengraphImage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'home' });

  return new ImageResponse(
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        width: '100%',
        height: '100%',
        backgroundColor: '#0066FF',
        color: '#FFFFFF',
        padding: '80px',
        fontFamily: 'sans-serif',
      }}
    >
      <div style={{ fontSize: 40, opacity: 0.9, letterSpacing: '0.02em' }}>incometally.com</div>
      <div
        style={{
          fontSize: 86,
          fontWeight: 700,
          marginTop: 24,
          lineHeight: 1.05,
          letterSpacing: '-0.02em',
        }}
      >
        {t('hero.title')}
      </div>
    </div>,
    { ...size }
  );
}
