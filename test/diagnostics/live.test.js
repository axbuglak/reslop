'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { findBin } = require('../../lib/common/bin.js');
const { nvimPaths } = require('../../lib/nvim/paths.js');
const {
  diagnose,
  forgetDiagnostics,
} = require('../../lib/diagnostics/runner.js');
const { tempDir } = require('../helpers.js');

const RM = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };
const HAS_NVIM = Boolean(findBin('nvim'));
const SKIP = HAS_NVIM ? false : 'nvim is not installed';
const LIVE_MS = 90000;
const BROKEN = 'def broken(:\n    pass\n';

const snapshot = (dir) => {
  const found = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== '.git') walk(file);
        continue;
      }
      const stat = fs.statSync(file);
      const body = fs.readFileSync(file, 'utf8');
      found.push(`${path.relative(dir, file)}|${stat.mtimeMs}|${body}`);
    }
  };
  walk(dir);
  return found.sort();
};

// Command lines of the processes that mention a folder (POSIX only)
const leftovers = (needle) => {
  if (process.platform === 'win32') return [];
  const done = spawnSync('ps', ['-A', '-o', 'command='], { encoding: 'utf8' });
  const lines = `${done.stdout}`.split('\n');
  return lines.filter((line) => line.includes(needle));
};

const setup = (t) => {
  const root = tempDir('reslop-diag-live-');
  t.after(() => {
    forgetDiagnostics();
    fs.rmSync(root, RM);
  });
  const rel = path.join('pkg dir', 'ünï code.py');
  fs.mkdirSync(path.join(root, 'pkg dir'));
  fs.writeFileSync(path.join(root, rel), BROKEN);
  return { root, rel };
};

test(
  'live: a run in the real nvim changes nothing and leaves no process',
  { skip: SKIP, timeout: LIVE_MS },
  async (t) => {
    const { root, rel } = setup(t);
    const before = snapshot(root);
    const list = await diagnose({ root, rel });
    assert.ok(list === null || Array.isArray(list));
    for (const item of list ?? []) {
      assert.ok(Number.isInteger(item.line) && item.line >= 1);
      assert.ok(['error', 'warn', 'info', 'hint'].includes(item.severity));
    }
    assert.deepEqual(snapshot(root), before);
    assert.deepEqual(leftovers(root), []);
  },
);

test(
  'live: an aborted run ends the nvim it started',
  { skip: SKIP, timeout: LIVE_MS },
  async (t) => {
    const { root, rel } = setup(t);
    const before = snapshot(root);
    const controller = new AbortController();
    const pending = diagnose({ root, rel, signal: controller.signal });
    await wait(600);
    controller.abort();
    assert.equal(await pending, null);
    await wait(1500);
    assert.deepEqual(snapshot(root), before);
    assert.deepEqual(leftovers(root), []);
  },
);

test(
  'live: pyright of Mason reports the syntax error of a python file',
  { skip: SKIP, timeout: LIVE_MS },
  async (t) => {
    const found = HAS_NVIM ? await nvimPaths() : null;
    const env = { ...process.env, PATH: found?.masonBin ?? '' };
    if (!found || !findBin('pyright-langserver', env)) {
      t.skip('pyright is not installed in Mason');
      return;
    }
    const { root, rel } = setup(t);
    const list = await diagnose({ root, rel });
    // The user config may not enable pyright: only a wrong answer is a failure
    if (!list || !list.length) {
      t.skip('nvim did not enable pyright');
      return;
    }
    assert.ok(
      list.some((item) => item.severity === 'error' && item.line === 1),
    );
    assert.deepEqual(fs.readFileSync(path.join(root, rel), 'utf8'), BROKEN);
  },
);
