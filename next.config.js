const createNextIntlPlugin = require('next-intl/plugin')
const { PHASE_PRODUCTION_BUILD } = require('next/constants')
const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts')

const productionDomain = 'incometally.com'

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Performance optimizations
  compress: true,
  poweredByHeader: false,
  // Optimize images
  images: {
    formats: ['image/avif', 'image/webp'],
  },
}

module.exports = (phase) => {
  const enableAdSense =
    phase === PHASE_PRODUCTION_BUILD &&
    process.env.VERCEL === '1' &&
    process.env.VERCEL_ENV === 'production' &&
    process.env.VERCEL_TARGET_ENV === 'production' &&
    process.env.VERCEL_PROJECT_PRODUCTION_URL === productionDomain

  return withNextIntl({
    ...nextConfig,
    env: { INCOMETALLY_ADSENSE_ORIGIN: enableAdSense ? `https://${productionDomain}` : '' },
  })
}

