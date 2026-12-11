import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { draftSchema, validateDraft } from './news-policy.mjs';
import { advanceRelease } from './news-release.mjs';

const countries = ['US', 'UK', 'DE', 'PL', 'FR', 'ES', 'IT', 'SE', 'PT'];
const topic =
  /income|withhold|payroll|earnings|wages|salary|minim(?:um|o)|federal tax|einkommen|lohn|sozialversicher|podat|dochod|skladk|wynagrod|ubezpieczen|impot|revenus?|salair|cotisation|irpf|retencion|salari|renta|impuesto|gravamen|irpef|redditi?|rendiment|retribuzion|lavorator|contribu|seguranca social|irs\b|isk|skatt|lon|inkomst|socialforsakring/i;
const active = ['draft', 'verify', 'approved', 'pr', 'merged'];
const editorial = ['draft', 'verify'];
const day = 24 * 60 * 60 * 1000;
const collector = fileURLToPath(new URL('./fetch-tax-news.py', import.meta.url));
const stateDir = process.env.INCOMETALLY_NEWS_STATE;

if (!stateDir || !isAbsolute(stateDir)) {
  throw new Error('INCOMETALLY_NEWS_STATE must be an absolute state directory.');
}

mkdirSync(stateDir, { recursive: true, mode: 0o700 });
const statePath = join(stateDir, 'state.json');

function readState() {
  try {
    const state = JSON.parse(readFileSync(statePath, 'utf8'));
    if (state.version !== 1 || typeof state.jobs !== 'object' || state.jobs === null) {
      throw new Error('Unrecognized Tax News state format.');
    }
    return state;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { version: 1, jobs: {}, lastPoll: null };
  }
}

const state = readState();

function save() {
  const tmp = `${statePath}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, statePath);
}

function cleanText(text) {
  return text.normalize('NFKD').replace(/\p{M}/gu, '');
}

function sourceTime(item) {
  const updated = Date.parse(item.sourceUpdatedAt);
  const published = Date.parse(item.sourcePublishedAt);
  return Number.isFinite(updated) && updated >= published ? updated : published;
}

function keyFor(item) {
  const url = new URL(item.sourceUrl);
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|fbclid$|gclid$)/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return createHash('sha256').update(`${item.country}\n${url.href}`).digest('hex');
}

function sourceCommand(args, timeout) {
  const output = execFileSync(
    process.env.INCOMETALLY_NEWS_PYTHON || 'python3',
    [collector, ...args],
    {
      encoding: 'utf8',
      timeout,
      maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'inherit'],
    }
  );
  return JSON.parse(output);
}

function editorialJob() {
  const now = Date.now();
  return Object.values(state.jobs).find(
    (job) => editorial.includes(job.phase) && (!job.lease || job.lease.expires <= now)
  );
}

function poll(targetUrl) {
  const now = Date.now();
  const incoming = sourceCommand(['--country', 'all'], 180_000);
  const counts = Object.fromEntries(countries.map((country) => [country, 0]));
  const feed = incoming.filter((item) => {
    if (!countries.includes(item.country) || typeof item.headline !== 'string') return false;
    const updated = sourceTime(item);
    if (!Number.isFinite(updated) || updated > now + day) return false;
    counts[item.country] += 1;
    if (targetUrl && item.sourceUrl === targetUrl) return true;
    return (
      updated >= now - 2 * day && topic.test(cleanText(`${item.headline} ${item.summary || ''}`))
    );
  });
  if (targetUrl && !feed.some((item) => item.sourceUrl === targetUrl)) {
    throw new Error('Requested notice was absent from the configured official feeds.');
  }

  for (const item of feed) {
    const key = keyFor(item);
    if (state.jobs[key]) continue;
    state.jobs[key] = { key, brief: item, phase: 'queued', observedAt: new Date().toISOString() };
  }
  state.lastPoll = { at: new Date().toISOString(), counts, candidates: feed.length };
  save();
  console.log(JSON.stringify(state.lastPoll));
}

function prepare(targetUrl) {
  if (Object.values(state.jobs).some((job) => active.includes(job.phase))) return;
  const pending = Object.values(state.jobs)
    .filter((job) => job.phase === 'queued' && sourceTime(job.brief) >= Date.now() - 3 * day)
    .sort((a, b) => sourceTime(b.brief) - sourceTime(a.brief));
  const job = targetUrl ? pending.find((item) => item.brief.sourceUrl === targetUrl) : pending[0];
  if (!job) return;

  try {
    const read = (url) =>
      sourceCommand(['--country', job.brief.country, '--evidence-url', url], 45_000);
    const original = read(job.brief.sourceUrl);
    const documents = [original];
    const attachments = (original.relatedUrls || []).filter((url) => /\.pdf(?:\?|$)/i.test(url));
    if (attachments[0]) {
      try {
        documents.push(read(attachments[0]));
      } catch {
        console.error(`Official attachment unavailable for ${job.key}.`);
      }
    }
    job.brief.documents = documents.map(({ url, name, text }) => ({ url, name, text }));
    if (
      !job.brief.documents.some(({ text }) => typeof text === 'string' && text.trim().length >= 160)
    ) {
      throw new Error('Insufficient primary source text.');
    }
    job.phase = 'draft';
    console.log(`Draft ready for ${job.brief.country} ${job.key}.`);
  } catch (error) {
    job.evidenceAttempts = (job.evidenceAttempts || 0) + 1;
    job.reason = String(error.message).slice(0, 500);
    if (job.evidenceAttempts >= 3) job.phase = 'held';
    console.error(`Could not prepare ${job.brief.country} ${job.key}: ${job.reason}`);
  }
  save();
}

async function tick(targetUrl) {
  const release = Object.values(state.jobs).find((job) =>
    ['approved', 'pr', 'merged'].includes(job.phase)
  );
  if (release && process.env.INCOMETALLY_NEWS_PUBLISH === '1') {
    const next = await advanceRelease(release);
    state.jobs[release.key] = next;
    save();
    console.log(`Release ${release.key}: ${next.phase}${next.reason ? ` (${next.reason})` : ''}`);
  }
  try {
    poll(targetUrl);
  } catch (error) {
    if (targetUrl) throw error;
    console.error(`Official feed scan failed: ${error.message}`);
  }
  prepare(targetUrl);
}

function claim() {
  const job = editorialJob();
  if (!job) return console.log('null');
  const stage = job.phase;
  job.lease = { token: randomUUID(), expires: Date.now() + 25 * 60 * 1000 };
  save();
  console.log(
    JSON.stringify({
      key: job.key,
      lease: job.lease.token,
      stage,
      brief: job.brief,
      officialPublicationDate: job.brief.sourcePublishedAt.slice(0, 10),
      draft: job.draft,
      schema: stage === 'draft' ? draftSchema : undefined,
    })
  );
}

function submit(key, lease, path) {
  const job = state.jobs[key];
  if (
    !job ||
    !editorial.includes(job.phase) ||
    !job.lease ||
    job.lease.token !== lease ||
    job.lease.expires <= Date.now()
  ) {
    throw new Error('Invalid or expired editorial claim.');
  }

  const submission = readFileSync(path, 'utf8');
  if (submission.length > 32_000) throw new Error('Editorial JSON exceeds the size limit.');
  const result = JSON.parse(submission);

  if (job.phase === 'draft') {
    const draft = result?.article
      ? {
          ...result,
          article: {
            ...result.article,
            sourcePublishedAt: job.brief.sourcePublishedAt.slice(0, 10),
          },
        }
      : result;
    const checked = validateDraft(job.brief, draft);
    if (checked.outcome === 'publish') {
      job.phase = 'verify';
      job.draft = draft;
      delete job.reason;
    } else {
      job.phase = checked.outcome === 'skip' ? 'skipped' : 'held';
      job.reason = checked.reasons.join(' ').slice(0, 500);
    }
  } else {
    const checked = validateDraft(job.brief, job.draft);
    const verified =
      result?.decision === 'approve' &&
      result.legalStatusVerified === true &&
      result.claimsVerified === true &&
      result.materialToReaders === true;
    if (checked.outcome === 'publish' && verified) {
      job.phase = 'approved';
      job.article = checked.article;
      delete job.reason;
    } else {
      job.phase = 'held';
      job.reason = String(
        result?.reason || checked.reasons.join(' ') || 'Independent verification did not pass.'
      ).slice(0, 500);
    }
  }

  delete job.lease;
  save();
  console.log(JSON.stringify({ key, phase: job.phase, reason: job.reason }));
}

const [command, ...args] = process.argv.slice(2);

switch (command) {
  case 'tick':
    await tick(args[0]);
    break;
  case 'ready':
    if (!editorialJob()) process.exitCode = 1;
    break;
  case 'claim':
    claim();
    break;
  case 'submit':
    submit(...args);
    break;
  case 'release-claim': {
    const [key, lease] = args;
    const job = state.jobs[key];
    if (lease && job?.lease?.token === lease) {
      delete job.lease;
      save();
    }
    break;
  }
  case 'retry-editorial': {
    const job = state.jobs[args[0]];
    if (
      !job ||
      job.phase !== 'held' ||
      job.release ||
      !job.brief.documents?.length ||
      Object.values(state.jobs).some((item) => active.includes(item.phase))
    ) {
      throw new Error('An editorial hold with source evidence and an idle queue are required.');
    }
    job.previousHold = job.reason;
    job.phase = 'draft';
    delete job.lease;
    delete job.reason;
    delete job.draft;
    delete job.article;
    save();
    console.log(JSON.stringify({ key: job.key, phase: job.phase, previousHold: job.previousHold }));
    break;
  }
  case 'status':
    console.log(
      JSON.stringify(
        {
          lastPoll: state.lastPoll,
          jobs: Object.values(state.jobs).map(({ key, phase, brief, reason, lease, release }) => ({
            key,
            phase,
            country: brief.country,
            title: brief.headline,
            sourceUrl: brief.sourceUrl,
            reason,
            leased: Boolean(lease && lease.expires > Date.now()),
            pr: release?.number,
          })),
        },
        null,
        2
      )
    );
    break;
  default:
    throw new Error(
      'Expected tick, ready, claim, submit, release-claim, retry-editorial, or status.'
    );
}
