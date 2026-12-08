'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { isHashObject } = require('metautil');

const { readJson } = require('../common/utilities.js');
const { MANIFEST, LOCKFILE } = require('../common/files.js');

// The reports of `npm audit` and `npm outdated` kept between runs: one file
// for each project root, in the user cache folder. Nothing here throws; a
// missing, corrupt or stale file is a miss.
const VERSION = 1;
const MINUTE_MS = 60 * 1000;
const HASH_LENGTH = 16;

// XDG, else LocalAppData on Windows, else ~/.cache
const cacheDir = (env = process.env, platform = process.platform) => {
  if (env.XDG_CACHE_HOME) return path.join(env.XDG_CACHE_HOME, 'reslop');
  if (platform === 'win32') {
    const local =
      env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(local, 'reslop');
  }
  return path.join(os.homedir(), '.cache', 'reslop');
};

const reportFile = (root, options = {}) => {
  const { env, platform } = options;
  const hash = crypto
    .createHash('sha1')
    .update(path.resolve(root))
    .digest('hex')
    .slice(0, HASH_LENGTH);
  return path.join(cacheDir(env, platform), `npm-${hash}.json`);
};

const statStamp = (file) => {
  try {
    const stat = fs.statSync(file);
    return `${stat.mtimeMs}:${stat.size}`;
  } catch {
    return 'missing';
  }
};

// `npm audit` reads the lockfile and `npm outdated` the manifest, so a change
// of either one makes the kept reports wrong
const reportStamp = (root) => {
  const stamp = (rel) => `${rel}:${statStamp(path.join(root, rel))}`;
  return [MANIFEST, LOCKFILE].map(stamp).join('|');
};

const isEntry = (pair) =>
  Array.isArray(pair) &&
  pair.length === 2 &&
  typeof pair[0] === 'string' &&
  isHashObject(pair[1]);

const toMap = (list) => {
  if (!Array.isArray(list) || !list.every(isEntry)) return null;
  return new Map(list);
};

const toList = (map) => (map ? [...map] : null);

const isFresh = (data, options) => {
  const now = (options.now ?? Date.now)();
  const age = now - data.checkedAt;
  return age >= 0 && age < options.ttlMinutes * MINUTE_MS;
};

// The kept reports of the wanted kinds (`audit`, `outdated`), or null when
// any of them is missing, stale, or from other files of the project
const readReports = (root, kinds, options) => {
  const data = readJson(reportFile(root, options));
  if (!isHashObject(data) || data.version !== VERSION) return null;
  if (typeof data.checkedAt !== 'number' || !isFresh(data, options)) {
    return null;
  }
  if (data.stamp !== reportStamp(root)) return null;
  const found = {};
  for (const kind of kinds) {
    const map = toMap(data[kind]);
    if (!map) return null;
    found[`${kind}Map`] = map;
  }
  return found;
};

// Returns false when the file could not be written
const writeReports = (root, reports, options) => {
  const file = reportFile(root, options);
  const body = JSON.stringify({
    version: VERSION,
    stamp: reportStamp(root),
    checkedAt: (options.now ?? Date.now)(),
    audit: toList(reports.auditMap),
    outdated: toList(reports.outdatedMap),
  });
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${body}\n`);
    return true;
  } catch {
    return false;
  }
};

module.exports = {
  cacheDir,
  reportFile,
  reportStamp,
  readReports,
  writeReports,
};
