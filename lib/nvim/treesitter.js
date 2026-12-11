'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { runProc } = require('../common/process.js');
const { nvimPaths } = require('./paths.js');
const { styleOf } = require('./styles.js');

const SCRIPT = path.join(__dirname, 'captures.lua');
const TEMP_PREFIX = 'reslop-ts-';
const TIMEOUT_MS = 8000;
const MAX_CHARS = 1024 * 1024;
const MAX_OUTPUT = 16 * 1024 * 1024;
const PARALLEL = 2;
const CACHE_SIZE = 32;

// No user config and no shada: the parsers and queries of nvim-treesitter
// are found in the data folder of nvim, which is on its default runtimepath
const nvimArgs = (file, name) => [
  '--headless',
  '-u',
  'NONE',
  '-i',
  'NONE',
  '-l',
  SCRIPT,
  file,
  name,
];

const splitLines = (text) => {
  const lines = text.replaceAll('\r\n', '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
};

// The UTF-16 offset of every byte offset of a line
const unitOffsets = (line) => {
  const offsets = [];
  let unit = 0;
  for (const char of line) {
    for (let i = Buffer.byteLength(char); i > 0; i--) offsets.push(unit);
    unit += char.length;
  }
  offsets.push(unit);
  return offsets;
};

const runsOf = (line, styles) => {
  const tokens = [];
  let start = 0;
  for (let i = 1; i <= line.length; i++) {
    if (i < line.length && styles[i] === styles[start]) continue;
    tokens.push({ text: line.slice(start, i), style: styles[start] });
    start = i;
  }
  return tokens;
};

// Tokens `{ text, style }` of a line from its spans `[from, to, capture]`
// with byte offsets; the last span of a place wins, as in nvim
const lineTokens = (line, spans) => {
  if (!line) return [];
  const ascii = Buffer.byteLength(line) === line.length;
  const offsets = ascii ? null : unitOffsets(line);
  const at = (byte) => (offsets ? offsets[byte] : byte) ?? line.length;
  const styles = new Array(line.length).fill('plain');
  for (const [from, to, name] of spans) {
    const style = styleOf(name);
    if (style) styles.fill(style, at(from), at(to));
  }
  return runsOf(line, styles);
};

// The tokens of every line of the text from the JSON of captures.lua
const tokensOfOutput = (text, stdout) => {
  if (!stdout.trim()) return null;
  const { lines: found } = JSON.parse(stdout);
  const lines = splitLines(text);
  return lines.map((line, i) => lineTokens(line, found[i] ?? []));
};

let active = 0;
const waiting = [];

// At most PARALLEL nvim processes at a time, the rest wait in turn
const withSlot = async (task) => {
  if (active < PARALLEL) active += 1;
  else await new Promise((resolve) => void waiting.push(resolve));
  try {
    return await task();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active -= 1;
  }
};

const removeDir = (dir) =>
  fs.promises
    .rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    .catch(() => {});

// The text goes through a temp file that keeps the extension of the name
const runCaptures = async (nvim, input, run) => {
  const { text, name, signal } = input;
  if (signal?.aborted) throw new Error('aborted');
  const prefix = path.join(os.tmpdir(), TEMP_PREFIX);
  const dir = await fs.promises.mkdtemp(prefix);
  try {
    const file = path.join(dir, path.basename(name));
    await fs.promises.writeFile(file, text);
    const options = { timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT, signal };
    const done = await run(nvim, nvimArgs(file, name), options);
    if (done.error || done.status !== 0) throw new Error('nvim failed');
    return tokensOfOutput(text, done.stdout);
  } finally {
    await removeDir(dir);
  }
};

const cache = new Map();

const keyOf = ({ text, name }) => {
  const hash = crypto.createHash('sha1').update(text).digest('hex');
  return `${name}\0${hash}`;
};

const remember = (key, value) => {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
};

const forgetCaptures = () => {
  cache.clear();
};

const findCaptures = async (input, deps) => {
  const { text, name } = input;
  if (typeof text !== 'string' || !name || !text) return null;
  if (text.length > MAX_CHARS) return null;
  const key = keyOf(input);
  if (cache.has(key)) {
    const kept = cache.get(key);
    remember(key, kept);
    return kept;
  }
  const found = await (deps.paths ?? nvimPaths)();
  if (!found) return null;
  const run = deps.run ?? runProc;
  const lines = await withSlot(() => runCaptures(found.nvim, input, run));
  remember(key, lines);
  return lines;
};

// Syntax of the text from the tree-sitter parsers of the nvim of the user:
// an array with the tokens `{ text, style }` of every line, or `null` when
// there is no nvim, no parser for the name, or anything fails. Never throws.
// `deps` is for tests: `paths`, `run`.
const captures = async (input, deps = {}) => {
  try {
    return await findCaptures(input, deps);
  } catch {
    return null;
  }
};

module.exports = {
  captures,
  forgetCaptures,
  lineTokens,
  tokensOfOutput,
  nvimArgs,
};
