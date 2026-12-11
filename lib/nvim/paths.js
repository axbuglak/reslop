'use strict';

const path = require('node:path');

const { findBin } = require('../common/bin.js');
const { runProc } = require('../common/process.js');

const ASK_MS = 5000;
const MASON_DIR = 'mason';

// nvim writes the folders it uses, one per line: data, then config
const ASK_LUA =
  'io.stdout:write(vim.fn.stdpath("data").."\\n"..vim.fn.stdpath("config"))';

const askArgs = () => [
  '--headless',
  '-u',
  'NONE',
  '-i',
  'NONE',
  '-c',
  `lua ${ASK_LUA}`,
  '-c',
  'qa!',
];

const lines = (text) =>
  `${text}`
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

// Where the nvim of the user keeps its files, found by asking nvim itself so
// that every platform and `$XDG_*` setting gives the right folder. `deps` is
// for tests: `run`, `find`, `env`, `platform`.
const askNvim = async (deps = {}) => {
  const { env = process.env, platform = process.platform } = deps;
  const find = deps.find ?? ((name) => findBin(name, env, platform));
  const run = deps.run ?? runProc;
  const nvim = find('nvim');
  if (!nvim) return null;
  const done = await run(nvim, askArgs(), { env, timeout: ASK_MS });
  const [data, config] = lines(done.stdout);
  if (done.error || !data || !config) return null;
  const mason = path.join(data, MASON_DIR, 'bin');
  return { nvim, data, config, masonBin: mason };
};

let kept = null;

// The paths of nvim: `{ nvim, data, config, masonBin }`, or `null` when nvim
// is not installed. It is asked once per process; the promise is shared.
const nvimPaths = (deps) => {
  if (deps) return askNvim(deps);
  kept ??= askNvim();
  return kept;
};

const forgetNvimPaths = () => {
  kept = null;
};

module.exports = { nvimPaths, forgetNvimPaths, askArgs };
