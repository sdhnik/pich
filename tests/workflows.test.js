import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workflowsDir = join(root, '.github', 'workflows');

const SHA_RE = /^[0-9a-f]{40}$/;
const USES_RE = /uses:\s*([^\s#]+)\s*(?:#\s*(\S+))?/g;
const USES_SHA_COMMENT_RE = /uses:\s*[^\s#]+@[0-9a-f]{40}\s+#\s*v\d+/;

describe('workflows', () => {
  const files = readdirSync(workflowsDir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));

  it('has workflow files', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it('every uses: is a 40-hex commit SHA', () => {
    for (const file of files) {
      const text = readFileSync(join(workflowsDir, file), 'utf8');
      const uses = [...text.matchAll(USES_RE)];
      expect(uses.length, file).toBeGreaterThan(0);
      for (const m of uses) {
        const ref = m[1];
        const at = ref.lastIndexOf('@');
        expect(at, `${file} ${ref}`).toBeGreaterThan(0);
        const sha = ref.slice(at + 1);
        expect(sha, `${file} ${ref}`).toMatch(SHA_RE);
      }
    }
  });

  it('every uses: has a trailing # vN comment', () => {
    for (const file of files) {
      const text = readFileSync(join(workflowsDir, file), 'utf8');
      // Steps commonly use `- uses:`; some jobs indent bare `uses:`.
      const lines = text.split('\n').filter((l) => /^\s*(?:-\s+)?uses:\s*/.test(l));
      expect(lines.length, file).toBeGreaterThan(0);
      for (const line of lines) {
        expect(line, `${file}: ${line}`).toMatch(USES_SHA_COMMENT_RE);
      }
    }
  });

  it('permissions are declared at top level', () => {
    for (const file of files) {
      const text = readFileSync(join(workflowsDir, file), 'utf8');
      // Top-level permissions: key at beginning of a line (not nested under jobs)
      expect(text, file).toMatch(/^permissions:\s*$/m);
      const beforeJobs = text.split(/^jobs:\s*$/m)[0];
      expect(beforeJobs, file).toMatch(/^permissions:\s*$/m);
    }
  });

  it('.nvmrc and engines are present', () => {
    const nvm = readFileSync(join(root, '.nvmrc'), 'utf8').trim();
    expect(nvm).toBe('22');
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    expect(pkg.engines?.node).toBe('>=22 <23');
  });

  it('pins match the approved action SHAs', () => {
    const expected = {
      'actions/checkout': '3d3c42e5aac5ba805825da76410c181273ba90b1',
      'actions/setup-node': '8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce',
      'actions/upload-pages-artifact': 'fc324d3547104276b827a68afc52ff2a11cc49c9',
      'actions/deploy-pages': '368f82528645a54fb793d4d04e342629a3f51346',
      'cloudflare/wrangler-action': '953926a2e2182532811c01a25e53647d93bf07c0',
    };
    for (const file of files) {
      const text = readFileSync(join(workflowsDir, file), 'utf8');
      for (const m of text.matchAll(USES_RE)) {
        const ref = m[1];
        const at = ref.lastIndexOf('@');
        const action = ref.slice(0, at);
        const sha = ref.slice(at + 1);
        if (expected[action]) expect(sha, `${file} ${action}`).toBe(expected[action]);
      }
    }
  });

  it('auto-menu.yml: режим годинника працює як розклад, без FORCE і DRY_RUN', () => {
    const text = readFileSync(join(workflowsDir, 'auto-menu.yml'), 'utf8');
    const options = [...text.split('options:')[1].split('permissions:')[0].matchAll(/^\s+- '(.+)'$/gm)].map((m) => m[1]);
    const clock = 'За розкладом (пише, лише коли пора)';
    expect(options).toContain(clock);
    // Вирази GitHub тут — ті самі ==, !=, && і ||, що й у JS.
    const envOf = (event, mode) => Object.fromEntries(['SCHEDULED', 'DRY_RUN', 'FORCE'].map((k) => {
      const expr = text.match(new RegExp(`^\\s+${k}: \\$\\{\\{ (.+) \\}\\}$`, 'm'))[1];
      return [k, new Function('github', 'inputs', `return ${expr}`)({ event_name: event }, { mode })];
    }));
    expect(envOf('schedule')).toEqual({ SCHEDULED: '1', DRY_RUN: '', FORCE: '' });
    expect(envOf('workflow_dispatch', clock)).toEqual({ SCHEDULED: '1', DRY_RUN: '', FORCE: '' });
    expect(envOf('workflow_dispatch', 'Скласти й записати')).toEqual({ SCHEDULED: '', DRY_RUN: '', FORCE: '1' });
    expect(envOf('workflow_dispatch', options[0])).toEqual({ SCHEDULED: '', DRY_RUN: '1', FORCE: '1' });
  });
});
