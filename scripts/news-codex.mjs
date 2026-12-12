import { spawn } from 'node:child_process';
import { lstat, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const editorTimeout = 240_000;

function invokeCodex(prompt, directory, output) {
  return new Promise((resolve, reject) => {
    const args = [
      'exec',
      '--ephemeral',
      '--sandbox',
      'read-only',
      '--skip-git-repo-check',
      '--ignore-user-config',
      '--disable',
      'shell_tool',
      '--disable',
      'unified_exec',
      '-c',
      'approval_policy="never"',
      '-c',
      'web_search="disabled"',
      '-c',
      'model_reasoning_effort="medium"',
      '--output-last-message',
      output,
      '-',
    ];
    const env = Object.fromEntries(
      ['PATH', 'HOME', 'CODEX_HOME', 'LANG', 'LC_ALL', 'SSL_CERT_FILE', 'SSL_CERT_DIR'].flatMap(
        (key) => (process.env[key] === undefined ? [] : [[key, process.env[key]]])
      )
    );
    const codex = spawn('codex', args, {
      cwd: directory,
      env,
      shell: false,
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      codex.kill('SIGKILL');
    }, editorTimeout);

    codex.stdin.on('error', () => {});
    codex.once('error', () => {
      clearTimeout(timer);
      reject(new Error('Codex could not start.'));
    });
    codex.once('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && !timedOut) resolve();
      else reject(new Error(timedOut ? 'Codex timed out.' : 'Codex did not complete.'));
    });
    codex.stdin.end(prompt);
  });
}

async function readDecision(path, maxSubmissionLength) {
  const file = await lstat(path);
  if (!file.isFile() || file.size > maxSubmissionLength * 4) throw new Error('Invalid output.');
  const text = (await readFile(path, 'utf8')).trim();
  const fenced = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(text);
  const result = JSON.parse(fenced ? fenced[1] : text);
  if (result === null || typeof result !== 'object' || Array.isArray(result)) {
    throw new Error('Invalid output.');
  }
  const serialized = JSON.stringify(result);
  if (serialized.length > maxSubmissionLength)
    throw new Error('Output exceeds the submission limit.');
  return result;
}

export async function runCodexDecision(prompt, maxOutputLength = 32_000) {
  const directory = await mkdtemp(join(tmpdir(), 'incometally-news-codex-'));
  try {
    const output = join(directory, 'last-message.txt');
    await invokeCodex(prompt, directory, output);
    return await readDecision(output, maxOutputLength);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
