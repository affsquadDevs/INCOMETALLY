import { runInNewContext } from 'node:vm';
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from 'next/constants';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import configureNext from '../../../next.config.js';
import AdSense from '../AdSense';

const production = {
  VERCEL: '1',
  VERCEL_ENV: 'production',
  VERCEL_TARGET_ENV: 'production',
  VERCEL_PROJECT_PRODUCTION_URL: 'incometally.com',
};

afterEach(() => vi.unstubAllEnvs());

describe('AdSense build gate', () => {
  it('enables the publisher tag on the IncomeTally production build', () => {
    for (const [name, value] of Object.entries(production)) vi.stubEnv(name, value);

    expect(configureNext(PHASE_PRODUCTION_BUILD).env?.INCOMETALLY_ADSENSE_ORIGIN).toBe(
      'https://incometally.com'
    );
  });

  it.each([
    ['local production', PHASE_PRODUCTION_BUILD, { VERCEL: undefined }],
    ['local dev', PHASE_DEVELOPMENT_SERVER, {}],
    ['preview', PHASE_PRODUCTION_BUILD, { VERCEL_ENV: 'preview', VERCEL_TARGET_ENV: 'preview' }],
    ['staging', PHASE_PRODUCTION_BUILD, { VERCEL_TARGET_ENV: 'staging' }],
    [
      'different Vercel project',
      PHASE_PRODUCTION_BUILD,
      { VERCEL_PROJECT_PRODUCTION_URL: 'example.com' },
    ],
  ])('emits no bootstrap for %s', (_name, phase, overrides) => {
    for (const [name, value] of Object.entries({ ...production, ...overrides })) {
      vi.stubEnv(name, value);
    }
    vi.stubEnv('INCOMETALLY_ADSENSE_ORIGIN', configureNext(phase).env?.INCOMETALLY_ADSENSE_ORIGIN);

    expect(renderToStaticMarkup(<AdSense />)).toBe('');
  });
});

function runAdSenseBootstrap(origin: string) {
  vi.stubEnv('INCOMETALLY_ADSENSE_ORIGIN', 'https://incometally.com');
  const markup = renderToStaticMarkup(<AdSense />);
  const script = markup.slice('<script>'.length, -'</script>'.length);
  const createElement = vi.fn(() => ({}));
  const after = vi.fn();

  runInNewContext(script, {
    location: { origin },
    document: { createElement, currentScript: { after } },
  });

  return { createElement, after };
}

describe('AdSense origin gate', () => {
  it('inserts the async publisher tag in the head on the approved HTTPS origin', () => {
    const { createElement, after } = runAdSenseBootstrap('https://incometally.com');

    expect(createElement).toHaveBeenCalledExactlyOnceWith('script');
    expect(after).toHaveBeenCalledExactlyOnceWith({
      async: true,
      crossOrigin: 'anonymous',
      src: 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-2980943706375055',
    });
  });

  it.each([
    'http://incometally.com',
    'https://incometally.com:444',
    'https://www.incometally.com',
    'https://staging.incometally.com',
    'https://incometally.com.example.com',
    'https://incometally.com.',
    'https://incometally-git-main-eleuhas-projects.vercel.app',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://[::1]:3000',
  ])('creates no publisher tag on %s', (origin) => {
    const { createElement, after } = runAdSenseBootstrap(origin);

    expect(createElement).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });
});
