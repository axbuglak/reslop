'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { isHashObject } = require('metautil');

const { readJson } = require('../common/utilities.js');
const { cacheDir } = require('../deps/report-cache.js');

// The list of pull requests kept between runs: one file for each repository,
// state and kind of access, in the user cache folder. Nothing here throws; a
// missing, corrupt or stale file is a miss.
const VERSION = 1;
const MINUTE_MS = 60 * 1000;
const HASH_LENGTH = 16;

const cacheKey = (repo, state, token) => {
  const access = token ? 'token' : 'anonymous';
  return `${repo.kind}|${repo.origin}|${repo.project}|${state}|${access}`;
};

const listFile = (key, options = {}) => {
  const { env, platform } = options;
  const hash = crypto
    .createHash('sha1')
    .update(key)
    .digest('hex')
    .slice(0, HASH_LENGTH);
  return path.join(cacheDir(env, platform), `pr-${hash}.json`);
};

const isFresh = (data, options) => {
  const now = (options.now ?? Date.now)();
  const age = now - data.savedAt;
  return age >= 0 && age < options.ttlMinutes * MINUTE_MS;
};

// `{ rows, more, savedAt }`, or null when nothing fresh is kept
const readList = (key, options) => {
  const data = readJson(listFile(key, options));
  if (!isHashObject(data) || data.version !== VERSION) return null;
  if (typeof data.savedAt !== 'number' || !Array.isArray(data.rows)) {
    return null;
  }
  if (!isFresh(data, options)) return null;
  return { rows: data.rows, more: data.more === true, savedAt: data.savedAt };
};

// Returns false when the file could not be written
const writeList = (key, list, options) => {
  const file = listFile(key, options);
  const savedAt = (options.now ?? Date.now)();
  const { rows, more } = list;
  const body = JSON.stringify({ version: VERSION, savedAt, rows, more });
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${body}\n`);
    return true;
  } catch {
    return false;
  }
};

module.exports = { cacheKey, listFile, readList, writeList };
