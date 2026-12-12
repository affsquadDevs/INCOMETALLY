import { describe, expect, it } from 'vitest';
import { advanceRelease, advanceTranslationRelease } from './news-release.mjs';
import { newsSourceHash } from '../src/lib/news-translation-source.mjs';
import translationLocales from '../src/content/news-translation-locales.json' with { type: 'json' };

const repo = 'repos/affsquadDevs/INCOMETALLY/';
const fullName = 'affsquadDevs/INCOMETALLY';
const file = 'src/content/news.json';
const translationsFile = 'src/content/news-translations.json';
const branch = `news-auto/${'a'.repeat(20)}`;
const translationBranch = `news-translations-auto/${'a'.repeat(20)}`;
const main = 'b'.repeat(40);
const head = 'c'.repeat(40);
const merge = 'd'.repeat(40);
const unexpectedHead = 'e'.repeat(40);
const preview = 'https://incometally-preview-eleuhas-projects.vercel.app/';
const production = 'https://incometally-production-eleuhas-projects.vercel.app/';
const sourceUrl = 'https://www.gov.uk/government/news/sample-payroll-update';
const article = {
  slug: 'uk-payroll-update',
  country: 'UK',
  title: 'The UK’s payroll notice for employers',
  description: 'What the published payroll notice says.',
  body: 'The government has published a payroll update.',
  publishedAt: '2026-12-11T22:30:00.000Z',
  sourcePublishedAt: '2026-12-11',
  effectiveDate: null,
  status: 'guidance',
  sources: [{ name: 'Government notice', url: sourceUrl }],
};
const url = `https://incometally.com/news/${article.slug}`;
const job = {
  key: 'a'.repeat(64),
  phase: 'approved',
  brief: { country: 'UK', sourceUrl },
  article,
  other: 'kept',
};
const bundle = {
  sourceHash: newsSourceHash(article),
  translations: Object.fromEntries(
    Object.keys(translationLocales).map((locale) => [
      locale,
      {
        title: `Approved local title (${locale})`,
        description: `Approved local description (${locale})`,
        body: `Approved local article (${locale})`,
      },
    ])
  ),
};
const translationJob = { key: job.key, phase: 'approved', article, bundle, other: 'kept' };

function fixture({ translating = false } = {}) {
  const expectedBranch = translating ? translationBranch : branch;
  const expectedFile = translating ? translationsFile : file;
  const mutations = [];
  const state = {
    mainSha: main,
    mainArticles: translating ? [article] : [],
    baseArticles: translating ? [article] : [],
    headArticles: [],
    mainTranslations: {},
    headTranslations: {},
    ref: null,
    pull: null,
    checkRuns: [],
    previewStatus: null,
    productionStatus: null,
    files: [{ filename: expectedFile, status: 'modified' }],
    previewCreator: 'vercel[bot]',
    loseOpenResponse: false,
    loseMergeResponse: false,
  };

  async function request(endpoint, { method = 'GET', body, accept } = {}) {
    if (method !== 'GET') mutations.push({ endpoint, method, body });
    if (endpoint === 'user') return { login: 'ReleaseOwner' };
    if (endpoint === 'graphql') {
      expect(body.variables.input.expectedHeadOid).toBe(main);
      expect(body.variables.input.branch).toEqual({
        repositoryNameWithOwner: fullName,
        branchName: expectedBranch,
      });
      const [addition] = body.variables.input.fileChanges.additions;
      expect(addition.path).toBe(expectedFile);
      const content = JSON.parse(Buffer.from(addition.contents, 'base64').toString('utf8'));
      if (translating) state.headTranslations = content;
      else state.headArticles = content;
      state.ref = head;
      return { data: { createCommitOnBranch: { commit: { oid: head } } } };
    }
    expect(endpoint.startsWith(repo)).toBe(true);
    const [path, query] = endpoint.slice(repo.length).split('?');
    const params = new URLSearchParams(query);
    if (path === 'git/ref/heads/main') return { object: { sha: state.mainSha } };
    if (path === `git/ref/heads/${expectedBranch}`) {
      if (!state.ref) throw Object.assign(new Error('Not found'), { status: 404 });
      return { object: { sha: state.ref } };
    }
    if (path === 'git/refs') {
      expect(body).toEqual({ ref: `refs/heads/${expectedBranch}`, sha: main });
      state.ref = main;
      return { object: { sha: main } };
    }
    if (path === `commits/${head}`) {
      return { sha: head, parents: [{ sha: main }], files: state.files };
    }
    if (path === `contents/${file}`) {
      expect(accept).toBe('application/vnd.github.raw+json');
      const ref = params.get('ref');
      if (translating && ref === main) return state.baseArticles;
      return ref === head ? state.headArticles : state.mainArticles;
    }
    if (path === `contents/${translationsFile}` && translating) {
      expect(accept).toBe('application/vnd.github.raw+json');
      return [head, merge].includes(params.get('ref'))
        ? state.headTranslations
        : state.mainTranslations;
    }
    if (path === 'pulls' && method === 'POST') {
      state.pull = {
        number: 42,
        user: { login: 'releaseowner' },
        base: { ref: 'main', repo: { full_name: fullName } },
        head: { ref: expectedBranch, repo: { full_name: fullName }, sha: head },
        body: body.body,
        commits: 1,
        state: 'open',
        mergeable: true,
        merged: false,
      };
      if (state.loseOpenResponse) throw new Error('Connection lost after opening the PR');
      return state.pull;
    }
    if (path === 'pulls') return state.pull ? [state.pull] : [];
    if (path === 'pulls/42') return state.pull;
    if (path === 'pulls/42/files') return state.files;
    if (path === 'pulls/42/merge') {
      expect(body).toEqual({ sha: head, merge_method: 'squash' });
      state.pull = { ...state.pull, merged: true, state: 'closed', merge_commit_sha: merge };
      if (state.loseMergeResponse) throw new Error('Connection lost after merging the PR');
      return { merged: true, sha: merge };
    }
    if (path === `commits/${head}/check-runs`) return { check_runs: state.checkRuns };
    if (path === 'deployments') {
      const environment = params.get('environment');
      const isPreview = environment === 'Preview';
      const sha = isPreview ? head : merge;
      expect(params.get('sha')).toBe(sha);
      return [
        {
          id: isPreview ? 1 : 2,
          sha,
          environment,
          creator: { login: isPreview ? state.previewCreator : 'vercel[bot]' },
        },
      ];
    }
    if (path === 'deployments/1/statuses' || path === 'deployments/2/statuses') {
      const isPreview = path === 'deployments/1/statuses';
      const status = isPreview ? state.previewStatus : state.productionStatus;
      if (!status) return [];
      return [
        {
          state: status,
          environment: isPreview ? 'Preview' : 'Production',
          environment_url: isPreview ? preview : production,
          creator: { login: 'vercel[bot]' },
        },
      ];
    }
    throw new Error(`Unexpected fixture request ${method} ${path}`);
  }

  return { request, mutations, state };
}

function check(conclusion, id = 1, sha = head) {
  return {
    name: 'lint-and-test',
    head_sha: sha,
    id,
    status: 'completed',
    conclusion,
    app: { slug: 'github-actions' },
  };
}

function renderArticle(canonical = url) {
  return `<title>${article.title} | Income Tally</title><link rel="canonical" href="${canonical}" />
    <script id="newsarticle-jsonld" type="application/ld+json">${JSON.stringify({
      '@type': 'NewsArticle',
      headline: article.title,
      url,
      datePublished: article.publishedAt,
    })}</script>`;
}

describe('News release', () => {
  it('creates exactly one JSON addition and resumes the same PR after a lost response', async () => {
    const api = fixture();
    api.state.loseOpenResponse = true;
    const staged = await advanceRelease(job, api);
    expect(staged).toMatchObject({
      phase: 'pr',
      release: { branch, headSha: head, number: 42 },
      other: 'kept',
    });
    expect(api.state.headArticles).toEqual([article]);
    expect(api.mutations.map(({ method }) => method)).toEqual(['POST', 'POST', 'POST']);
    expect(await advanceRelease(job, api)).toEqual(staged);
    expect(api.mutations).toHaveLength(3);
  });

  it('deduplicates official notice URL variants against upstream main before writing', async () => {
    const api = fixture();
    api.state.mainArticles = [
      {
        ...article,
        slug: 'earlier-article',
        sources: [
          {
            name: 'Official notice',
            url: 'https://gov.uk/government/news/sample-payroll-update?utm_source=news#details',
          },
        ],
      },
    ];
    expect(await advanceRelease(job, api)).toMatchObject({
      phase: 'held',
      reason: /already exists/,
    });
    expect(api.mutations).toHaveLength(0);
  });

  it('holds a changed head or an unrelated file before any merge', async () => {
    const api = fixture();
    const staged = await advanceRelease(job, api);
    api.state.pull.head.sha = unexpectedHead;
    expect(await advanceRelease(staged, api)).toMatchObject({
      phase: 'held',
      reason: /head changed/,
    });
    api.state.pull.head.sha = head;
    api.state.files.push({ filename: 'README.md', status: 'modified' });
    expect(await advanceRelease(staged, api)).toMatchObject({ phase: 'held', reason: /outside/ });
    expect(api.mutations).toHaveLength(3);
  });

  it('ignores a different commit and a non-Vercel deployment, then blocks newer failed CI', async () => {
    const api = fixture();
    const staged = await advanceRelease(job, api);
    api.state.checkRuns = [check('success', 1, unexpectedHead)];
    api.state.previewStatus = 'success';
    expect(await advanceRelease(staged, api)).toMatchObject({ phase: 'pr', reason: /Waiting/ });
    api.state.checkRuns = [check('success')];
    api.state.previewCreator = 'another-deploy-bot';
    expect(await advanceRelease(staged, api)).toMatchObject({ phase: 'pr', reason: /Waiting/ });
    api.state.checkRuns = [check('success'), check('failure', 2)];
    expect(await advanceRelease(staged, api)).toMatchObject({ phase: 'held', reason: /failure/ });
    expect(api.mutations).toHaveLength(3);
  });

  it('squash merges conditionally and waits for exact production and correct live metadata', async () => {
    const api = fixture();
    const staged = await advanceRelease(job, api);
    api.state.checkRuns = [check('success')];
    api.state.previewStatus = 'success';
    api.state.loseMergeResponse = true;
    const merged = await advanceRelease(staged, api);
    expect(merged).toMatchObject({
      phase: 'merged',
      release: { mergeSha: merge, previewUrl: preview },
    });
    const unreachable = () => {
      throw new Error('Should not fetch without successful deploy');
    };
    expect(await advanceRelease(merged, { ...api, fetchPage: unreachable })).toMatchObject({
      phase: 'merged',
    });
    api.state.productionStatus = 'success';
    const wrongCanonical = () => Promise.resolve(new Response(renderArticle(`${url}/wrong`)));
    expect(await advanceRelease(merged, { ...api, fetchPage: wrongCanonical })).toMatchObject({
      phase: 'held',
    });
    const fetchPage = (requestedUrl) => {
      expect(requestedUrl).toBe(url);
      return Promise.resolve(new Response(renderArticle()));
    };
    expect(await advanceRelease(merged, { ...api, fetchPage })).toMatchObject({
      phase: 'published',
      release: { mergeSha: merge, productionUrl: production, publishedUrl: url },
    });
    expect(api.mutations.filter(({ method }) => method === 'PUT')).toHaveLength(1);
  });
});

describe('News translation release', () => {
  it('only upserts the approved slug in the translation file and recovers the same pull request', async () => {
    const api = fixture({ translating: true });
    const priorBundle = { ...bundle, sourceHash: 'b'.repeat(64) };
    api.state.mainTranslations = { 'other-article': priorBundle, [article.slug]: priorBundle };
    api.state.loseOpenResponse = true;

    const staged = await advanceTranslationRelease(translationJob, api);
    expect(staged).toMatchObject({
      phase: 'pr',
      release: { branch: translationBranch, headSha: head, number: 42 },
      other: 'kept',
    });
    expect(api.state.headTranslations).toEqual({
      'other-article': priorBundle,
      [article.slug]: bundle,
    });
    expect(api.state.headArticles).toEqual([]);
    expect(api.state.pull.body).toContain(bundle.sourceHash);
    expect(await advanceTranslationRelease(translationJob, api)).toEqual(staged);
    expect(api.mutations).toHaveLength(3);
  });

  it('holds incomplete translation inputs before creating a branch', async () => {
    const api = fixture({ translating: true });
    const translations = { ...bundle.translations };
    delete translations.fr;
    const next = await advanceTranslationRelease(
      { ...translationJob, bundle: { ...bundle, translations } },
      api
    );
    expect(next).toMatchObject({ phase: 'held', reason: /complete approved translations/ });
    expect(api.mutations).toHaveLength(0);
  });

  it('holds when the English source on current main changed after staging', async () => {
    const api = fixture({ translating: true });
    const staged = await advanceTranslationRelease(translationJob, api);
    api.state.checkRuns = [check('success')];
    api.state.previewStatus = 'success';
    api.state.mainSha = unexpectedHead;
    api.state.mainArticles = [{ ...article, description: 'Corrected after translation.' }];

    expect(await advanceTranslationRelease(staged, api)).toMatchObject({
      phase: 'held',
      reason: /English News source changed/,
    });
    expect(api.mutations.filter(({ method }) => method === 'PUT')).toHaveLength(0);
  });

  it('holds an unexpected change to another slug in the same file', async () => {
    const api = fixture({ translating: true });
    const staged = await advanceTranslationRelease(translationJob, api);
    api.state.headTranslations['another-article'] = bundle;
    expect(await advanceTranslationRelease(staged, api)).toMatchObject({
      phase: 'held',
      reason: /exactly the approved JSON edit/,
    });
    expect(api.mutations.filter(({ method }) => method === 'PUT')).toHaveLength(0);
  });

  it('requires all localized pages to carry the correct canonical, title, and language', async () => {
    const api = fixture({ translating: true });
    const staged = await advanceTranslationRelease(translationJob, api);
    api.state.checkRuns = [check('success')];
    api.state.previewStatus = 'success';
    const merged = await advanceTranslationRelease(staged, api);
    expect(merged).toMatchObject({ phase: 'merged', release: { mergeSha: merge } });
    api.state.productionStatus = 'success';
    const installed = api.state.headTranslations;
    api.state.headTranslations = {};
    expect(await advanceTranslationRelease(merged, api)).toMatchObject({
      phase: 'held',
      reason: /exact production commit lacks/,
    });
    api.state.headTranslations = installed;
    let active = 0;
    let maxActive = 0;
    function fetchFixture(problem) {
      return async (requestedUrl, options) => {
        expect(options.redirect).toBe('manual');
        expect(options.signal.aborted).toBe(false);
        const locale = new URL(requestedUrl).pathname.split('/')[1];
        const translation = bundle.translations[locale];
        maxActive = Math.max(maxActive, ++active);
        await new Promise((resolve) => setImmediate(resolve));
        active--;
        if (locale === 'el' && problem === 404) return new Response(null, { status: 404 });
        return new Response(`<title>${translation.title} | Income Tally</title><link rel="canonical" href="${requestedUrl}" />
          <script id="newsarticle-jsonld" type="application/ld+json">${JSON.stringify({
            '@type': 'NewsArticle',
            headline: translation.title,
            url: requestedUrl,
            datePublished: article.publishedAt,
            inLanguage: locale === 'el' && problem === 'language' ? 'en' : locale,
          })}</script>`);
      };
    }

    expect(
      await advanceTranslationRelease(merged, { ...api, fetchImpl: fetchFixture(404) })
    ).toMatchObject({
      phase: 'merged',
      reason: /el translation \(HTTP 404\)/,
    });
    expect(
      await advanceTranslationRelease(merged, { ...api, fetchImpl: fetchFixture('language') })
    ).toMatchObject({
      phase: 'held',
      reason: /live el translation/,
    });
    const published = await advanceTranslationRelease(merged, {
      ...api,
      fetchImpl: fetchFixture(),
    });
    expect(published).toMatchObject({ phase: 'published', release: { productionUrl: production } });
    expect(published.release.publishedUrls).toEqual(
      Object.fromEntries(
        Object.keys(translationLocales).map((locale) => [
          locale,
          `https://incometally.com/${locale}/news/${article.slug}`,
        ])
      )
    );
    expect(maxActive).toBe(4);
  });
});
