#!/usr/bin/env node
/**
 * FAM-041: report auto-menu failure as a single open GitHub Issue labelled
 * `auto-menu-failure` (create label/issue if missing; otherwise append a comment, at most one in QUIET_HOURS).
 *
 * Text is a fixed template: workflow name, event type, run URL, timestamp only.
 * Never include logs, error messages, menus, stock, health data, sheet names or credentials.
 *
 * Injectable `run` for tests (no network). Exits non-zero if reporting itself fails.
 */

import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const FAILURE_LABEL = 'auto-menu-failure';

const FIELD_MAX = 200;

/** Hourly runs: comment on an open issue at most once in this many hours. */
export const QUIET_HOURS = 20;

/** Flatten a template field to one line: control chars → space, then cap length. */
export function flattenField(value, max = FIELD_MAX) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .slice(0, max);
}

/** Fixed issue/comment body — only workflow metadata, never secrets or menu data. */
export function failureTemplate(env = process.env, now = () => new Date()) {
  const server = flattenField(env.GITHUB_SERVER_URL || 'https://github.com').replace(/\/$/, '');
  const repo = flattenField(env.GITHUB_REPOSITORY || '');
  const runId = flattenField(env.GITHUB_RUN_ID || '');
  const runUrl = repo && runId ? `${server}/${repo}/actions/runs/${runId}` : '(run URL unavailable)';
  return [
    'Auto-menu failure report',
    '',
    `Workflow: ${flattenField(env.GITHUB_WORKFLOW || '(unknown)')}`,
    `Event: ${flattenField(env.GITHUB_EVENT_NAME || '(unknown)')}`,
    `Run URL: ${flattenField(runUrl)}`,
    `Timestamp: ${flattenField(now().toISOString())}`,
  ].join('\n');
}

/** Default runner: spawn argv via child_process (no shell). */
export function defaultRunner(argv, sp = spawnSync) {
  const [cmd, ...args] = argv;
  const r = sp(cmd, args, { encoding: 'utf8' });
  if (r.error) throw r.error;
  if (r.status !== 0) {
    const err = new Error(`command failed: ${cmd} ${args.join(' ')} (exit ${r.status})`);
    err.stderr = r.stderr;
    err.stdout = r.stdout;
    err.status = r.status;
    throw err;
  }
  return { stdout: r.stdout || '', stderr: r.stderr || '', status: r.status ?? 0 };
}

/**
 * @param {object} opts
 * @param {(argv: string[]) => {stdout:string,stderr?:string,status?:number}} opts.run
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @param {() => Date} [opts.now]
 */
export async function reportFailure({ run, env = process.env, now = () => new Date() } = {}) {
  if (typeof run !== 'function') throw new Error('reportFailure requires an injectable run(argv) runner');
  const body = failureTemplate(env, now);
  const repo = env.GITHUB_REPOSITORY;
  if (!repo) throw new Error('GITHUB_REPOSITORY is required');
  if (!env.GH_TOKEN && !env.GITHUB_TOKEN) throw new Error('GH_TOKEN (or GITHUB_TOKEN) is required');

  try {
    run(['gh', 'label', 'create', FAILURE_LABEL, '--repo', repo, '--force', '--description', 'Auto-menu workflow failure']);
  } catch (e) {
    const listed = run(['gh', 'label', 'list', '--repo', repo, '--json', 'name', '--limit', '100']);
    const names = JSON.parse(listed.stdout || '[]').map((x) => x.name);
    if (!names.includes(FAILURE_LABEL)) throw e;
  }

  const listed = run([
    'gh', 'issue', 'list',
    '--repo', repo,
    '--label', FAILURE_LABEL,
    '--state', 'open',
    '--json', 'number,updatedAt',
    '--limit', '5',
  ]);
  const issues = JSON.parse(listed.stdout || '[]');
  if (!Array.isArray(issues)) throw new Error('unexpected gh issue list payload');

  if (issues.length === 0) {
    run([
      'gh', 'issue', 'create',
      '--repo', repo,
      '--title', 'Auto-menu workflow failure',
      '--label', FAILURE_LABEL,
      '--body', body,
    ]);
    return { action: 'created', body };
  }

  const numbers = issues.map((i) => Number(i.number)).filter((n) => Number.isFinite(n));
  if (numbers.length === 0) throw new Error('open issues missing number fields');
  const sorted = [...numbers].sort((a, b) => a - b);
  if (sorted.length > 1) {
    console.error(`more than one open issue exists: ${sorted.join(' ')}`);
  }
  const number = sorted[0];
  const touched = Date.parse(issues.find((i) => Number(i.number) === number)?.updatedAt ?? '');
  if (now().getTime() - touched < QUIET_HOURS * 3600000) return { action: 'quiet', number, body };
  run(['gh', 'issue', 'comment', String(number), '--repo', repo, '--body', body]);
  return { action: 'commented', number, body };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  reportFailure({ run: (argv) => defaultRunner(argv) })
    .then(() => { process.exitCode = 0; })
    .catch((err) => {
      console.error(err.message || err);
      process.exitCode = 1;
    });
}
