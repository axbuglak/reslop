'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { findBin } = require('../common/bin.js');
const { runProc } = require('../common/process.js');
const { nvimPaths } = require('../nvim/paths.js');
const { fromNvim, fromLint } = require('./model.js');

const SCRIPT = path.join(__dirname, 'diagnostics.lua');
const TEMP_PREFIX = 'reslop-diag-';
// The script of nvim waits this long for the servers; the process may take
// longer to start and to quit
const WAIT_MS = 8000;
const TIMEOUT_MS = 15000;
const MAX_BYTES = 1024 * 1024;
const MAX_OUTPUT = 4 * 1024 * 1024;
const PARALLEL = 1;
const MAX_WAITING = 3;
const CACHE_SIZE = 64;

// Linters of Mason for the files nvim could not be asked about, by extension
// or name; they write `file:line: message`
const LINTERS = new Map([
  ['.c', 'cpplint'],
  ['.cc', 'cpplint'],
  ['.cpp', 'cpplint'],
  ['.cxx', 'cpplint'],
  ['.h', 'cpplint'],
  ['.hpp', 'cpplint'],
  ['.cmake', 'cmakelint'],
  ['cmakelists.txt', 'cmakelint'],
]);

const linterOf = (file) => {
  const name = path.basename(file).toLowerCase();
  return LINTERS.get(name) ?? LINTERS.get(path.extname(name)) ?? null;
};

// The user config is loaded, no swap file and no shada, writing is off
const nvimArgs = (file) => [
  '--headless',
  '-n',
  '-m',
  '-i',
  'NONE',
  file,
  '-S',
  SCRIPT,
];

const DROPPED = Symbol('dropped');

let active = 0;
const waiting = [];

// At most PARALLEL runs at a time. The newest request is served first and
// only MAX_WAITING wait: a file left behind on the screen is not worth a run.
// A dropped request gives `DROPPED`.
const withSlot = async (task) => {
  if (active < PARALLEL) {
    active += 1;
  } else {
    const turn = await new Promise((resolve) => {
      waiting.push(resolve);
      if (waiting.length > MAX_WAITING) waiting.shift()(false);
    });
    if (!turn) return DROPPED;
  }
  try {
    return await task();
  } finally {
    const next = waiting.pop();
    if (next) next(true);
    else active -= 1;
  }
};

const removeDir = (dir) =>
  fs.promises
    .rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    .catch(() => {});

const runNvim = async (found, file, options, run) => {
  const env = { ...process.env, RESLOP_DIAG_MS: `${WAIT_MS}` };
  const spawned = { ...options, env, timeout: TIMEOUT_MS };
  const done = await run(found.nvim, nvimArgs(file), spawned);
  if (done.error || done.status !== 0) return null;
  return fromNvim(done.stdout);
};

// The Mason folder comes first, then PATH
const toolOf = (name, masonBin) => {
  const own = process.env.PATH ?? process.env.Path ?? '';
  const env = { ...process.env, PATH: `${masonBin}${path.delimiter}${own}` };
  return findBin(name, env);
};

const runLinter = async (found, file, options, run) => {
  const name = linterOf(file);
  const bin = name ? toolOf(name, found.masonBin) : '';
  if (!bin) return null;
  const shell = /\.(cmd|bat)$/i.test(bin);
  const done = await run(bin, [file], {
    ...options,
    shell,
    timeout: TIMEOUT_MS,
  });
  if (done.error) return null;
  return fromLint(`${done.stdout}\n${done.stderr}`, name);
};

const lintFile = async (found, file, options, run) => {
  const list = await runNvim(found, file, options, run);
  return list ?? runLinter(found, file, options, run);
};

// The text goes through a temp file that keeps the name of the file
const lintText = async (found, input, options, run) => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), TEMP_PREFIX));
  try {
    const file = path.join(dir, path.basename(input.rel));
    await fs.promises.writeFile(file, input.text);
    return await lintFile(found, file, options, run);
  } finally {
    await removeDir(dir);
  }
};

const cache = new Map();

const remember = (key, value) => {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
};

const forgetDiagnostics = () => {
  cache.clear();
};

// A file is the same while its time and size are, a text while its hash is
const keyOf = async (file, text) => {
  if (typeof text === 'string') {
    const hash = crypto.createHash('sha1').update(text).digest('hex');
    return `${file}\0${hash}`;
  }
  const stat = await fs.promises.stat(file);
  if (!stat.isFile() || stat.size > MAX_BYTES) return null;
  return `${file}\0${stat.mtimeMs}\0${stat.size}`;
};

const findDiagnostics = async (input, deps) => {
  const { root, rel, text, signal } = input;
  const copy = typeof text === 'string';
  if (!root || !rel || (copy && text.length > MAX_BYTES)) return null;
  const found = await (deps.paths ?? nvimPaths)();
  if (!found) return null;
  const file = path.join(root, rel);
  const key = await keyOf(file, text);
  if (key === null) return null;
  if (cache.has(key)) return cache.get(key);
  const run = deps.run ?? runProc;
  const options = { cwd: root, maxBuffer: MAX_OUTPUT, signal };
  const lint = copy ? lintText : lintFile;
  const target = copy ? input : file;
  const list = await withSlot(() => lint(found, target, options, run));
  if (list === DROPPED || signal?.aborted) return null;
  remember(key, list);
  return list;
};

// The diagnostics of a file of the worktree from the nvim of the user, with
// his config, or from a linter of Mason if that fails: an array of
// `{ line, col, severity, message, source }`, or `null` when there is no nvim,
// no answer or any failure. Never throws. A `text` is checked in a temp copy
// instead of the file. `deps` is for tests: `paths`, `run`.
const diagnose = async (input, deps = {}) => {
  try {
    return await findDiagnostics(input, deps);
  } catch {
    return null;
  }
};

module.exports = { diagnose, forgetDiagnostics, nvimArgs, linterOf };
