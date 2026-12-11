import { describe, expect, it } from 'vitest';
import { advanceRelease } from './news-release.mjs';

const repo = 'repos/affsquadDevs/INCOMETALLY/';
const fullName = 'affsquadDevs/INCOMETALLY';
const file = 'src/content/news.json';
const branch = `news-auto/${'a'.repeat(20)}`;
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

function fixture() {
  const mutations = [];
  const state = {
    mainArticles: [],
    headArticles: [],
    ref: null,
    pull: null,
    checkRuns: [],
    previewStatus: null,
    productionStatus: null,
    files: [{ filename: file, status: 'modified' }],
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
        branchName: branch,
      });
      const [addition] = body.variables.input.fileChanges.additions;
      expect(addition.path).toBe(file);
      state.headArticles = JSON.parse(Buffer.from(addition.contents, 'base64').toString('utf8'));
      state.ref = head;
      return { data: { createCommitOnBranch: { commit: { oid: head } } } };
    }
    expect(endpoint.startsWith(repo)).toBe(true);
    const [path, query] = endpoint.slice(repo.length).split('?');
    const params = new URLSearchParams(query);
    if (path === 'git/ref/heads/main') return { object: { sha: main } };
    if (path === `git/ref/heads/${branch}`) {
      if (!state.ref) throw Object.assign(new Error('Not found'), { status: 404 });
      return { object: { sha: state.ref } };
    }
    if (path === 'git/refs') {
      expect(body).toEqual({ ref: `refs/heads/${branch}`, sha: main });
      state.ref = main;
      return { object: { sha: main } };
    }
    if (path === `commits/${head}`) {
      return { sha: head, parents: [{ sha: main }], files: state.files };
    }
    if (path === `contents/${file}`) {
      expect(accept).toBe('application/vnd.github.raw+json');
      return params.get('ref') === head ? state.headArticles : state.mainArticles;
    }
    if (path === 'pulls' && method === 'POST') {
      state.pull = {
        number: 42,
        user: { login: 'releaseowner' },
        base: { ref: 'main', repo: { full_name: fullName } },
        head: { ref: branch, repo: { full_name: fullName }, sha: head },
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
