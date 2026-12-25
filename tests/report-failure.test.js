import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  FAILURE_LABEL,
  failureTemplate,
  flattenField,
  reportFailure,
} from '../scripts/report-failure.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function fakeEnv(extra = {}) {
  return {
    GH_TOKEN: 'ghs_test_token_not_real',
    GITHUB_REPOSITORY: 'sdhnik/pich',
    GITHUB_WORKFLOW: 'Меню на тиждень',
    GITHUB_EVENT_NAME: 'schedule',
    GITHUB_RUN_ID: '123456789',
    GITHUB_SERVER_URL: 'https://github.com',
    // Environment pollution that must NEVER appear in the report body
    GOOGLE_SERVICE_ACCOUNT_KEY: '{"private_key":"SECRET_PEM","client_email":"bot@x.iam.gserviceaccount.com"}',
    LAST_ERROR: 'Error: sheet «Господа» stock health mealPlan buyRequests failed',
    MENU_DUMP: 'борщ;stock=0;health=bad',
    ...extra,
  };
}

function makeRunner({ openIssues = [], updatedAt } = {}) {
  const calls = [];
  const open = [...openIssues];
  const labels = new Set();
  const run = (argv) => {
    calls.push(argv);
    const [cmd, sub, action, ...rest] = argv;
    if (cmd !== 'gh') throw new Error(`unexpected cmd ${cmd}`);
    if (sub === 'label' && action === 'create') {
      labels.add(rest[0]);
      return { stdout: '', status: 0 };
    }
    if (sub === 'label' && action === 'list') {
      return { stdout: JSON.stringify([...labels].map((name) => ({ name }))), status: 0 };
    }
    if (sub === 'issue' && action === 'list') {
      return { stdout: JSON.stringify(open.map((number) => ({ number, updatedAt }))), status: 0 };
    }
    if (sub === 'issue' && action === 'create') {
      const bodyIdx = rest.indexOf('--body');
      open.push(42);
      return { stdout: 'https://github.com/sdhnik/pich/issues/42', status: 0, body: rest[bodyIdx + 1] };
    }
    if (sub === 'issue' && action === 'comment') {
      const num = rest[0];
      const bodyIdx = rest.indexOf('--body');
      return { stdout: '', status: 0, number: num, body: rest[bodyIdx + 1] };
    }
    throw new Error(`unhandled argv: ${argv.join(' ')}`);
  };
  return { run, calls, open, labels };
}

describe('report-failure script', () => {
  it('creates an issue when none is open', async () => {
    const { run, calls, open } = makeRunner({ openIssues: [] });
    const env = fakeEnv();
    const fixed = new Date('2026-12-15T10:00:00.000Z');
    const result = await reportFailure({ run, env, now: () => fixed });
    expect(result.action).toBe('created');
    expect(open).toEqual([42]);
    expect(calls.some((a) => a[0] === 'gh' && a[1] === 'label' && a[2] === 'create' && a[3] === FAILURE_LABEL)).toBe(true);
    expect(calls.some((a) => a[1] === 'issue' && a[2] === 'create')).toBe(true);
    expect(calls.some((a) => a[1] === 'issue' && a[2] === 'comment')).toBe(false);
    expect(result.body).toContain('Workflow: Меню на тиждень');
    expect(result.body).toContain('Event: schedule');
    expect(result.body).toContain('https://github.com/sdhnik/pich/actions/runs/123456789');
    expect(result.body).toContain('2026-12-15T10:00:00.000Z');
  });

  it('comments when an open auto-menu-failure issue exists', async () => {
    const { run, calls } = makeRunner({ openIssues: [7] });
    const result = await reportFailure({ run, env: fakeEnv(), now: () => new Date('2026-12-15T11:00:00.000Z') });
    expect(result.action).toBe('commented');
    expect(result.number).toBe(7);
    const comment = calls.find((a) => a[1] === 'issue' && a[2] === 'comment');
    expect(comment[3]).toBe('7');
    expect(calls.some((a) => a[1] === 'issue' && a[2] === 'create')).toBe(false);
  });

  it('hourly runs: comments again only after the quiet period', async () => {
    const { run, calls } = makeRunner({ openIssues: [7], updatedAt: '2026-12-15T10:20:00Z' });
    const at = async (iso) => (await reportFailure({ run, env: fakeEnv(), now: () => new Date(iso) })).action;
    expect(await at('2026-12-15T11:20:00Z')).toBe('quiet');
    expect(calls.some((a) => a[1] === 'issue' && a[2] !== 'list')).toBe(false);
    expect(await at('2026-12-16T07:20:00Z')).toBe('commented');
  });

  it('with several open issues comments only the lowest number and never creates', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { run, calls } = makeRunner({ openIssues: [12, 3, 7] });
      const result = await reportFailure({ run, env: fakeEnv(), now: () => new Date('2026-12-15T11:30:00.000Z') });
      expect(result.action).toBe('commented');
      expect(result.number).toBe(3);
      const comments = calls.filter((a) => a[1] === 'issue' && a[2] === 'comment');
      expect(comments).toHaveLength(1);
      expect(comments[0][3]).toBe('3');
      expect(calls.some((a) => a[1] === 'issue' && a[2] === 'create')).toBe(false);
      expect(errSpy).toHaveBeenCalledTimes(1);
      const msg = String(errSpy.mock.calls[0][0]);
      expect(msg).toBe('more than one open issue exists: 3 7 12');
    } finally {
      errSpy.mockRestore();
    }
  });

  it('template contains no forbidden content even if env has secrets and errors', () => {
    const body = failureTemplate(fakeEnv(), () => new Date('2026-12-15T12:00:00.000Z'));
    expect(body).not.toMatch(/SECRET|private_key|GOOGLE_SERVICE|Господа|mealPlan|buyRequests|stock|health|Error:|борщ/i);
    expect(body).toMatch(/^Auto-menu failure report/);
    expect(body.split('\n').filter((l) => l.startsWith('Workflow:') || l.startsWith('Event:') || l.startsWith('Run URL:') || l.startsWith('Timestamp:'))).toHaveLength(4);
  });

  it('flattens hostile template fields (newlines, control chars, fake key text) to one capped line', () => {
    const hostile = 'line1\nprivate_key:\r\n-----BEGIN\u0007FAKE-----\nline2';
    const body = failureTemplate(
      fakeEnv({
        GITHUB_WORKFLOW: hostile,
        GITHUB_EVENT_NAME: 'sched\nule\twith\x1bESC',
        GITHUB_REPOSITORY: 'org/repo\nwith\nbreak',
        GITHUB_RUN_ID: '999\n1000',
        GITHUB_SERVER_URL: 'https://github.com\n/evil',
      }),
      () => new Date('2026-12-15T12:00:00.000Z'),
    );
    const workflowLine = body.split('\n').find((l) => l.startsWith('Workflow:'));
    const eventLine = body.split('\n').find((l) => l.startsWith('Event:'));
    const urlLine = body.split('\n').find((l) => l.startsWith('Run URL:'));
    expect(workflowLine).toBeDefined();
    expect(workflowLine).not.toMatch(/[\r\n]/);
    expect(workflowLine).toContain('private_key:');
    expect(workflowLine.startsWith('Workflow: ')).toBe(true);
    expect(workflowLine.slice('Workflow: '.length).length).toBeLessThanOrEqual(200);
    expect(eventLine).not.toMatch(/[\r\n\t\x1b]/);
    expect(urlLine).not.toMatch(/[\r\n]/);
    expect(flattenField(`${'x'.repeat(250)}\ny`)).toHaveLength(200);
    expect(flattenField('a\nb\rc\x00d')).toBe('a b c d');
  });

  it('surfaces runner failure (reporting exits non-zero path)', async () => {
    const run = () => { throw new Error('gh unavailable'); };
    await expect(reportFailure({ run, env: fakeEnv() })).rejects.toThrow(/gh unavailable/);
  });
});

describe('auto-menu.yml reporting job structure (FAM-041)', () => {
  const yml = readFileSync(join(root, '.github/workflows/auto-menu.yml'), 'utf8');

  it('keeps top-level and menu job on contents: read; report has contents: read + issues: write', () => {
    expect(yml).toMatch(/^permissions:\n  contents: read\n/m);
    const menuBlock = yml.slice(yml.indexOf('  menu:'), yml.indexOf('  report:'));
    const reportBlock = yml.slice(yml.indexOf('  report:'));
    expect(menuBlock).not.toMatch(/issues:\s*write/);
    expect(reportBlock).toMatch(/permissions:\s*\n\s*contents:\s*read\s*\n\s*issues:\s*write/);
    expect([...yml.matchAll(/issues:\s*write/g)]).toHaveLength(1);
  });

  it('checks hourly, 06:17–21:17 Cyprus time, one run at a time', () => {
    expect(yml).toMatch(/schedule:\n    - cron: '17 6-21 \* \* \*'\n      timezone: 'Asia\/Nicosia'/);
    expect([...yml.matchAll(/cron:/g)]).toHaveLength(1);
    expect(yml).toMatch(/concurrency:\n  group: auto-menu\n  cancel-in-progress: false/);
  });

  it('report job has no setup-node or npm ci', () => {
    const reportBlock = yml.slice(yml.indexOf('  report:'));
    expect(reportBlock).not.toMatch(/setup-node/);
    expect(reportBlock).not.toMatch(/npm ci/);
    expect(reportBlock).toMatch(/actions\/checkout@/);
    expect(reportBlock).toMatch(/node scripts\/report-failure\.mjs/);
  });

  it('report needs menu and runs only on failure', () => {
    const reportBlock = yml.slice(yml.indexOf('  report:'));
    expect(reportBlock).toMatch(/needs:\s*menu/);
    expect(reportBlock).toMatch(/if:\s*failure\(\)/);
  });

  it('menu job still runs the menu script (stays red on failure)', () => {
    const menuBlock = yml.slice(yml.indexOf('  menu:'), yml.indexOf('  report:'));
    expect(menuBlock).toMatch(/node scripts\/auto-menu\.js/);
    expect(menuBlock).not.toMatch(/report-failure/);
  });
});
