'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { runGit, requireOk } = require('./worktree.js');
const { depFileMeta, relOf, LOCKFILE } = require('../common/files.js');

// A file name is a name, not a pattern, for every command here
const LITERAL = { env: { GIT_LITERAL_PATHSPECS: '1' } };

const probe = (top, args) => runGit(args, top, LITERAL);

const git = async (top, args) => requireOk(await probe(top, args));

const isInside = (top, rel) => {
  const from = path.relative(top, path.resolve(top, rel));
  if (!from || path.isAbsolute(from)) return false;
  return from !== '..' && !from.startsWith(`..${path.sep}`);
};

const inHead = async (top, rel) => {
  const found = await probe(top, ['cat-file', '-e', `HEAD:${rel}`]);
  return found.status === 0;
};

const inIndex = async (top, rel) => {
  const listed = await git(top, ['ls-files', '--stage', '-z', '--', rel]);
  return listed.stdout.length > 0;
};

// What is not committed yet in one path, staged or not, goes back to HEAD:
// a tracked file is restored in the index and in the worktree, a file that
// was added is removed, and one that is not tracked is deleted
const discardPath = async (top, rel) => {
  if (await inHead(top, rel)) {
    const args = ['restore', '-s', 'HEAD', '--worktree', '--staged', '--', rel];
    await git(top, args);
    return;
  }
  if (await inIndex(top, rel)) {
    await git(top, ['rm', '-f', '--', rel]);
    return;
  }
  fs.rmSync(path.join(top, rel), { force: true });
};

// The lockfile of a package.json goes with it, but only when it changed
const lockOf = (rel) => {
  const meta = depFileMeta(rel);
  return meta && meta.kind === 'manifest' ? relOf(meta.dir, LOCKFILE) : '';
};

const isDirty = async (top, rel) => {
  const args = ['status', '--porcelain', '-z', '--', rel];
  return (await git(top, args)).stdout.length > 0;
};

// Throws when git fails or the path is not inside the repository. A path
// without changes is left alone: an ignored file is not ours to delete
const discardFile = async (top, rel) => {
  if (!rel || !isInside(top, rel)) {
    throw new Error(`not in the repository: ${rel}`);
  }
  if (await isDirty(top, rel)) await discardPath(top, rel);
  const lock = lockOf(rel);
  if (!lock) return;
  const dirty = await isDirty(top, lock);
  if (dirty) await discardPath(top, lock);
};

module.exports = { discardFile };
