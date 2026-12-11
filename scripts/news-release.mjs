import { execFile } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

const REPO = 'affsquadDevs/INCOMETALLY';
const OWNER = REPO.split('/')[0];
const BASE = 'main';
const NEWS_FILE = 'src/content/news.json';
const SITE = 'https://incometally.com';
const SHA = /^[a-f0-9]{40}$/;
const VERCEL = 'vercel[bot]';

const httpsUrl = z.url({ protocol: /^https$/ });
const articleSchema = z.strictObject({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  country: z.enum(['US', 'UK', 'DE', 'PL', 'FR', 'ES', 'IT', 'SE', 'PT']),
  title: z.string().trim().min(1).max(110),
  description: z.string().trim().min(1),
  body: z.string().trim().min(1),
  publishedAt: z.iso.datetime(),
  sourcePublishedAt: z.iso.date(),
  effectiveDate: z.union([z.iso.date(), z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)]).nullable(),
  status: z.enum(['announcement', 'guidance', 'enacted']),
  sources: z.array(z.strictObject({ name: z.string().trim().min(1), url: httpsUrl })).min(1),
});

const commitMutation = `
  mutation($input: CreateCommitOnBranchInput!) {
    createCommitOnBranch(input: $input) { commit { oid } }
  }
`;

class ReleaseError extends Error {
  constructor(message, { status, retryable = false } = {}) {
    super(message);
    this.status = status;
    this.retryable = retryable;
  }
}

function cliRequest(path, { method = 'GET', body, accept } = {}) {
  const args = ['api', '--hostname', 'github.com', '--method', method, path];
  if (body) args.push('--input', '-');
  if (accept) args.push('--header', `Accept: ${accept}`);

  return new Promise((resolve, reject) => {
    const processHandle = execFile(
      'gh',
      args,
      {
        timeout: 20_000,
        maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, GH_PROMPT_DISABLED: '1' },
      },
      (error, stdout, stderr) => {
        if (error) {
          const status = Number(/\(HTTP (\d{3})\)/.exec(stderr)?.[1]) || undefined;
          const retryable =
            error.killed ||
            status === 408 ||
            status === 429 ||
            status >= 500 ||
            /rate limit|temporary failure|timed out|connection reset|unexpected EOF/i.test(stderr);
          reject(
            new ReleaseError(`GitHub ${method} failed${status ? ` (HTTP ${status})` : ''}.`, {
              status,
              retryable,
            })
          );
          return;
        }

        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(new ReleaseError('GitHub returned an unreadable response.'));
        }
      }
    );
    processHandle.stdin.on('error', () => {});
    processHandle.stdin.end(body ? JSON.stringify(body) : undefined);
  });
}

async function githubRequest(path, options) {
  try {
    return await cliRequest(path, options);
  } catch (error) {
    if ((options?.method ?? 'GET') !== 'GET' || !error.retryable) throw error;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    return cliRequest(path, options);
  }
}

function repoClient(request) {
  return (path, options) => request(`repos/${REPO}/${path}`, options);
}

function update(job, phase, reason, release = {}) {
  return { ...job, phase, reason, release: { ...job.release, ...release } };
}

function dedupUrl(value) {
  const url = new URL(value);
  url.hostname = url.hostname.replace(/^www\./, '');
  url.hash = '';
  url.pathname = url.pathname.replace(/\/$/, '');
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.+|fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.href;
}

function duplicate(articles, job) {
  const primaryUrl = dedupUrl(job.brief.sourceUrl);
  return articles.some(
    (article) =>
      article.slug === job.article.slug ||
      article.sources.some(({ url }) => dedupUrl(url) === primaryUrl)
  );
}

async function readArticles(repo, ref) {
  const articles = await repo(`contents/${NEWS_FILE}?ref=${encodeURIComponent(ref)}`, {
    accept: 'application/vnd.github.raw+json',
  });
  if (!z.array(articleSchema).safeParse(articles).success) {
    throw new ReleaseError('News JSON at the GitHub reference is invalid.');
  }
  return articles;
}

async function readBranch(repo, name) {
  try {
    const ref = await repo(`git/ref/heads/${name}`);
    if (!SHA.test(ref.object?.sha))
      throw new ReleaseError('GitHub returned an invalid branch commit.');
    return ref.object.sha;
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

function marker(job) {
  return `<!-- incometally-news:${job.key} -->`;
}

async function findPull(repo, branch) {
  const query = new URLSearchParams({
    state: 'all',
    head: `${OWNER}:${branch}`,
    base: BASE,
    per_page: '2',
  });
  const matches = await repo(`pulls?${query}`);
  if (matches.length > 1)
    throw new ReleaseError('Multiple pull requests use the reserved News branch.');
  return matches[0];
}

function checkPull(job, pull, branch, login) {
  if (
    !Number.isSafeInteger(pull.number) ||
    pull.user?.login?.toLowerCase() !== login ||
    pull.base?.repo?.full_name?.toLowerCase() !== REPO.toLowerCase() ||
    pull.head?.repo?.full_name?.toLowerCase() !== REPO.toLowerCase() ||
    pull.base.ref !== BASE ||
    pull.head.ref !== branch ||
    !SHA.test(pull.head.sha) ||
    !pull.body?.startsWith(`${marker(job)}\n`)
  ) {
    throw new ReleaseError('The pull request identity does not match the approved News job.');
  }
  if (job.release?.headSha && pull.head.sha !== job.release.headSha) {
    throw new ReleaseError('The pull request head changed after staging.');
  }
  if (pull.draft || (pull.state === 'closed' && !pull.merged)) {
    throw new ReleaseError('The News pull request was moved to draft or closed without merging.');
  }
  if (pull.commits !== undefined && pull.commits !== 1) {
    throw new ReleaseError('The News pull request contains more or fewer than one commit.');
  }
}

function pullState(pull, branch) {
  return {
    branch,
    number: pull.number,
    headSha: pull.head.sha,
    prUrl: `https://github.com/${REPO}/pull/${pull.number}`,
  };
}

async function verifyCommit(repo, head, job) {
  const commit = await repo(`commits/${head}?per_page=2`);
  if (
    commit.sha !== head ||
    commit.parents?.length !== 1 ||
    commit.files?.length !== 1 ||
    commit.files[0].filename !== NEWS_FILE ||
    commit.files[0].status !== 'modified'
  ) {
    throw new ReleaseError('The News commit changes something outside the approved JSON addition.');
  }

  const [before, after] = await Promise.all([
    readArticles(repo, commit.parents[0].sha),
    readArticles(repo, head),
  ]);
  if (duplicate(before, job) || !isDeepStrictEqual(after, [...before, job.article])) {
    throw new ReleaseError(
      'The News commit does not contain exactly the approved article addition.'
    );
  }
}

async function stageBranch(request, repo, job, branch, main, articles) {
  let head = await readBranch(repo, branch);
  if (!head) {
    try {
      const created = await repo('git/refs', {
        method: 'POST',
        body: { ref: `refs/heads/${branch}`, sha: main },
      });
      head = created.object?.sha;
    } catch (error) {
      head = await readBranch(repo, branch);
      if (!head) throw error;
    }
  }

  if (head !== main) {
    const compared = await repo(`compare/${head}...${main}?per_page=2`);
    if (compared.status !== 'ahead' || compared.merge_base_commit?.sha !== head) {
      if (compared.behind_by !== 1) {
        throw new ReleaseError('The existing News branch contains unexpected commits.');
      }
      await verifyCommit(repo, head, job);
      return head;
    }

    // A previous attempt created the ref, but main advanced before the file was committed.
    const advanced = await repo(`git/refs/heads/${branch}`, {
      method: 'PATCH',
      body: { sha: main, force: false },
    });
    if (advanced.object?.sha !== main)
      throw new ReleaseError('GitHub did not advance the empty News branch to main.');
  }

  try {
    const committed = await request('graphql', {
      method: 'POST',
      body: {
        query: commitMutation,
        variables: {
          input: {
            branch: { repositoryNameWithOwner: REPO, branchName: branch },
            expectedHeadOid: main,
            message: { headline: `Publish News: ${job.article.slug}` },
            fileChanges: {
              additions: [
                {
                  path: NEWS_FILE,
                  contents: Buffer.from(
                    `${JSON.stringify([...articles, job.article], null, 2)}\n`
                  ).toString('base64'),
                },
              ],
            },
          },
        },
      },
    });
    head = committed.data?.createCommitOnBranch?.commit?.oid;
    if (!SHA.test(head)) throw new ReleaseError('GitHub did not confirm the exact News commit.');
  } catch (error) {
    head = await readBranch(repo, branch);
    if (!head || head === main) throw error;
  }

  await verifyCommit(repo, head, job);
  return head;
}

async function openPull(repo, job, branch) {
  try {
    return await repo('pulls', {
      method: 'POST',
      body: {
        head: branch,
        base: BASE,
        title: `Publish News: ${job.article.title}`,
        body: `${marker(job)}\n\nApproved official notice: ${job.brief.sourceUrl}`,
      },
    });
  } catch (error) {
    // A lost response or competing retry may have created the same PR.
    const recovered = await findPull(repo, branch);
    if (recovered) return repo(`pulls/${recovered.number}`);
    throw error;
  }
}

async function stageRelease(request, repo, job, branch, login) {
  let pull = await findPull(repo, branch);
  if (pull) {
    pull = await repo(`pulls/${pull.number}`);
    checkPull(job, pull, branch, login);
    await verifyCommit(repo, pull.head.sha, job);
    if (pull.merged) return recoverMerge(repo, job, pull, branch);
  } else {
    const main = await readBranch(repo, BASE);
    if (!main) throw new ReleaseError('The GitHub production branch is missing.');
    const articles = await readArticles(repo, main);
    if (duplicate(articles, job))
      throw new ReleaseError('An article with this slug or official notice already exists.');

    const headSha = await stageBranch(request, repo, job, branch, main, articles);
    pull = await openPull(repo, job, branch);
    checkPull({ ...job, release: { ...job.release, headSha } }, pull, branch, login);
  }
  return update(job, 'pr', 'Waiting for CI and the Vercel preview.', pullState(pull, branch));
}

async function vercelDeployment(repo, sha, environment) {
  const query = new URLSearchParams({ sha, environment, per_page: '10' });
  const deployments = await repo(`deployments?${query}`);
  const deployment = deployments.find(
    (entry) =>
      entry.sha === sha && entry.environment === environment && entry.creator?.login === VERCEL
  );
  if (!deployment) return null;

  const results = await repo(`deployments/${deployment.id}/statuses?per_page=10`);
  const statuses = results.filter(
    (status) => status.environment === environment && status.creator?.login === VERCEL
  );
  let status = statuses[0];
  if (status?.state === 'inactive') {
    // A newer rollout can supersede an exact deployment that did succeed.
    status = statuses.find((entry) => entry.state === 'success') ?? status;
  }
  if (['error', 'failure', 'inactive'].includes(status?.state)) {
    throw new ReleaseError(`The exact Vercel ${environment} deployment ended in ${status.state}.`);
  }
  if (status?.state !== 'success') return null;
  const url = URL.parse(status.environment_url);
  if (
    !url ||
    url.protocol !== 'https:' ||
    !/^incometally-[a-z0-9-]+-eleuhas-projects\.vercel\.app$/.test(url.hostname)
  ) {
    throw new ReleaseError(`Vercel did not provide a valid ${environment} deployment URL.`);
  }
  return url.href;
}

async function passedCi(repo, sha) {
  const result = await repo(`commits/${sha}/check-runs?check_name=lint-and-test&filter=latest`);
  const check = result.check_runs
    .filter(
      (run) =>
        run.head_sha === sha && run.name === 'lint-and-test' && run.app?.slug === 'github-actions'
    )
    .sort((a, b) => b.id - a.id)[0];
  if (check?.status !== 'completed') return false;
  if (check.conclusion !== 'success') {
    throw new ReleaseError(
      `The latest exact-head GitHub lint-and-test check ended in ${check.conclusion}.`
    );
  }
  return true;
}

function mergedRelease(job, pull, branch, release = {}) {
  if (!pull.merged || !SHA.test(pull.merge_commit_sha)) {
    throw new ReleaseError('GitHub did not confirm the squash merge commit.');
  }
  return update(job, 'merged', 'Waiting for the exact Vercel production deployment.', {
    ...pullState(pull, branch),
    ...release,
    mergeSha: pull.merge_commit_sha,
  });
}

async function recoverMerge(repo, job, pull, branch) {
  const [ci, previewUrl] = await Promise.all([
    passedCi(repo, pull.head.sha),
    vercelDeployment(repo, pull.head.sha, 'Preview'),
    verifyCommit(repo, pull.head.sha, job),
  ]);
  if (!ci || !previewUrl) {
    return update(
      job,
      'pr',
      'The PR merged, but exact-head CI or preview success is still unverified.',
      pullState(pull, branch)
    );
  }
  return mergedRelease(job, pull, branch, { previewUrl });
}

async function mergePull(repo, job, branch, login) {
  const number = job.release?.number;
  if (!Number.isSafeInteger(number) || !SHA.test(job.release?.headSha)) {
    throw new ReleaseError('The staged News pull request is missing its exact head identity.');
  }
  let pull = await repo(`pulls/${number}`);
  checkPull(job, pull, branch, login);
  if (pull.merged) return recoverMerge(repo, job, pull, branch);

  const files = await repo(`pulls/${number}/files?per_page=2`);
  if (files.length !== 1 || files[0].filename !== NEWS_FILE || files[0].status !== 'modified') {
    throw new ReleaseError('The pull request has changes outside the approved News JSON addition.');
  }
  if (pull.mergeable === false)
    throw new ReleaseError('The News pull request conflicts with main.');
  if (pull.mergeable !== true)
    return update(job, 'pr', 'Waiting for GitHub to determine mergeability.');

  const { headSha } = job.release;
  await verifyCommit(repo, headSha, job);
  const [ci, previewUrl, articles] = await Promise.all([
    passedCi(repo, headSha),
    vercelDeployment(repo, headSha, 'Preview'),
    readArticles(repo, BASE),
  ]);
  if (duplicate(articles, job))
    throw new ReleaseError('The article slug or official notice appeared on main before merge.');
  if (!ci || !previewUrl)
    return update(job, 'pr', 'Waiting for exact-head CI and Vercel preview success.');

  // The REST merge SHA precondition is equivalent to gh pr merge --match-head-commit.
  try {
    const result = await repo(`pulls/${number}/merge`, {
      method: 'PUT',
      body: { sha: headSha, merge_method: 'squash' },
    });
    if (!result.merged || !SHA.test(result.sha)) {
      throw new ReleaseError('GitHub declined the exact-head squash merge.');
    }
  } catch (error) {
    pull = await repo(`pulls/${number}`);
    checkPull(job, pull, branch, login);
    if (!pull.merged) throw error;
    return mergedRelease(job, pull, branch, { previewUrl });
  }

  pull = await repo(`pulls/${number}`);
  checkPull(job, pull, branch, login);
  return mergedRelease(job, pull, branch, { previewUrl });
}

function pageMatches(html, article, url) {
  const canonical = [...html.matchAll(/<link\b[^>]*>/gi)].some(
    ([tag]) => /\srel="canonical"/.test(tag) && /\shref="([^"]+)"/.exec(tag)?.[1] === url
  );
  const markup = /<script\b[^>]*\sid="newsarticle-jsonld"[^>]*>([\s\S]*?)<\/script>/i.exec(
    html
  )?.[1];
  const escapedTitle = article.title
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#x27;');
  const title = html.includes(`<title>${escapedTitle} | Income Tally</title>`);
  if (!canonical || !title || !markup) return false;
  try {
    const data = JSON.parse(markup);
    return (
      data['@type'] === 'NewsArticle' &&
      data.headline === article.title &&
      data.url === url &&
      data.datePublished === article.publishedAt
    );
  } catch {
    return false;
  }
}

async function verifyPublication(repo, job, branch, login, fetchPage) {
  const { number, mergeSha, headSha } = job.release ?? {};
  if (!Number.isSafeInteger(number) || !SHA.test(mergeSha) || !SHA.test(headSha)) {
    throw new ReleaseError('The merged News job is missing its exact release identity.');
  }
  const pull = await repo(`pulls/${number}`);
  checkPull(job, pull, branch, login);
  if (!pull.merged || pull.merge_commit_sha !== mergeSha) {
    throw new ReleaseError('The stored merge commit no longer matches the pull request.');
  }

  const productionUrl = await vercelDeployment(repo, mergeSha, 'Production');
  if (!productionUrl)
    return update(job, 'merged', 'Waiting for the exact Vercel production deployment.');

  const publishedUrl = `${SITE}/news/${job.article.slug}`;
  let response;
  let html;
  try {
    response = await fetchPage(publishedUrl, {
      headers: {
        'User-Agent': 'IncomeTally news release verification',
        'Cache-Control': 'no-cache',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status === 200) html = await response.text();
  } catch {
    return update(
      job,
      'merged',
      'Production deployment succeeded, but the public page request failed.',
      { productionUrl }
    );
  }
  if (response.status === 404 || response.status === 429 || response.status >= 500) {
    return update(
      job,
      'merged',
      `Waiting for the live article to respond (HTTP ${response.status}).`,
      { productionUrl }
    );
  }
  if (response.status !== 200 || !pageMatches(html, job.article, publishedUrl)) {
    throw new ReleaseError(
      'The live article did not return its approved headline and self-canonical URL.'
    );
  }
  return update(
    job,
    'published',
    'Verified the exact production deployment and the live article.',
    {
      productionUrl,
      publishedUrl,
    }
  );
}

export async function advanceRelease(job, { request = githubRequest, fetchPage = fetch } = {}) {
  if (!['approved', 'pr', 'merged'].includes(job.phase)) return job;

  try {
    const article = articleSchema.safeParse(job.article);
    if (
      !/^[a-f0-9]{64}$/.test(job.key) ||
      !article.success ||
      job.article.slug.length > 100 ||
      !isDeepStrictEqual(article.data, job.article) ||
      job.article.country !== job.brief?.country ||
      !job.article.sources.some(({ url }) => url === job.brief.sourceUrl)
    ) {
      throw new ReleaseError(
        'The release job does not contain a valid approved article and official notice.'
      );
    }
    const branch = `news-auto/${job.key.slice(0, 20)}`;
    if (job.release?.branch && job.release.branch !== branch) {
      throw new ReleaseError(
        'The stored release branch differs from the deterministic job branch.'
      );
    }

    const repo = repoClient(request);
    const viewer = await request('user');
    const login = viewer.login?.toLowerCase();
    if (!login)
      throw new ReleaseError('The GitHub CLI did not confirm its authenticated identity.');

    if (job.phase === 'approved') return await stageRelease(request, repo, job, branch, login);
    if (job.phase === 'pr') return await mergePull(repo, job, branch, login);
    return await verifyPublication(repo, job, branch, login, fetchPage);
  } catch (error) {
    if (error instanceof ReleaseError) {
      return update(job, error.retryable ? job.phase : 'held', error.message);
    }
    return update(job, 'held', 'The release encountered an unexpected response.');
  }
}
