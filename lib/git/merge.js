'use strict';

// Merge the base branch into a pull request in a worktree of its own. The
// working tree, the index and the branches of the user are never touched: the
// only things made are the refs under refs/reslop/, the folder
// <git-dir>/reslop/pr-N and the branch reslop/pr-N.

const fs = require('node:fs');
const path = require('node:path');

const { runGit, requireOk } = require('./worktree.js');
const { resolveGitDirs } = require('./local.js');
const { hasConflicts } = require('../diff/conflicts.js');

// A file name is a name, not a pattern, for every command here
const LITERAL = { env: { GIT_LITERAL_PATHSPECS: '1' } };

const SOURCE_REFS = {
  github: (number) => `refs/pull/${number}/head`,
  gitlab: (number) => `refs/merge-requests/${number}/head`,
};

const HEAD_KINDS = { github: 'pr', gitlab: 'mr' };

const WORK_DIR = 'reslop';
const WORK_RE = /^pr-(\d+)$/;

// A branch or remote name: no space, no ref syntax, no control character,
// and never an option or a forced refspec at the start
const NAME_BAD = [
  /^[-+]/,
  /[\s~^:?*[\\]/,
  /\.\./,
  /@\{/,
  /\/\//,
  /\/$/,
  /\.lock$/,
  /\.$/,
];

const hasControl = (text) =>
  [...text].some((char) => char.charCodeAt(0) < 32 || char === '\x7f');

const READ_ONLY = 'read-only: conflicts are not resolved here';

const refuseWrites = (readOnly) => {
  if (readOnly) throw new Error(READ_ONLY);
};

const checkNumber = (number) => {
  if (!Number.isInteger(number) || number < 1) {
    throw new Error(`not a pull request number: ${number}`);
  }
};

const checkName = (name, what) => {
  const text = `${name ?? ''}`;
  if (!text || hasControl(text) || NAME_BAD.some((bad) => bad.test(text))) {
    throw new Error(`not a usable ${what}: ${text}`);
  }
};

// The refs and the branch that one pull request uses
const refsFor = (host, number) => {
  checkNumber(number);
  const source = SOURCE_REFS[host];
  if (!source) throw new Error(`no merge for the host ${host}`);
  return {
    source: source(number),
    head: `refs/reslop/${HEAD_KINDS[host]}/${number}`,
    base: `refs/reslop/base/${number}`,
    branch: `reslop/pr-${number}`,
  };
};

const git = async (cwd, args, fallback) =>
  requireOk(await runGit(args, cwd, LITERAL), fallback);

const probe = (cwd, args) => runGit(args, cwd, LITERAL);

const commonDirOf = (top) => {
  const dirs = resolveGitDirs(top);
  if (!dirs) throw new Error('not a git repository');
  return dirs.commonDir;
};

// The folder of the worktree of one pull request
const mergeDir = (top, number) => {
  checkNumber(number);
  return path.join(commonDirOf(top), WORK_DIR, `pr-${number}`);
};

// Git writes paths with `/`; the file system wants its own separator, and a
// path from outside must stay inside the worktree
const worktreeFile = (dir, rel) => {
  const parts = `${rel}`.split('/');
  const bad = parts.some((part) => part === '..' || part.includes('\0'));
  if (!rel || bad || path.isAbsolute(rel) || /^[a-z]:/i.test(rel)) {
    throw new Error(`not in the worktree: ${rel}`);
  }
  return path.join(dir, ...parts);
};

const branchExists = async (top, branch) => {
  const ref = `refs/heads/${branch}`;
  const found = await probe(top, ['show-ref', '--verify', '--quiet', ref]);
  return found.status === 0;
};

const mergePending = async (dir) => {
  const found = await probe(dir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']);
  return found.status === 0;
};

const STAGE_KIND = {
  '1,2,3': 'text',
  '2,3': 'text',
  '1,3': 'pr-deleted',
  '1,2': 'base-deleted',
  2: 'pr-added',
  3: 'base-added',
};

const isText = (buffer) => {
  if (buffer.includes(0)) return false;
  return Buffer.from(buffer.toString('utf8'), 'utf8').equals(buffer);
};

const readBuffer = async (dir, rel) => {
  try {
    return await fs.promises.readFile(worktreeFile(dir, rel));
  } catch {
    return null;
  }
};

// A file that git could not merge as lines, or that is not UTF-8, is never
// edited here: only one side is taken
const kindOf = async (dir, rel, stages) => {
  const kind = STAGE_KIND[stages.join(',')] ?? 'other';
  if (kind !== 'text') return kind;
  const buffer = await readBuffer(dir, rel);
  return buffer && isText(buffer) ? 'text' : 'binary';
};

const parseStages = (stdout) => {
  const found = new Map();
  for (const entry of stdout.split('\0').filter(Boolean)) {
    const tab = entry.indexOf('\t');
    const stage = Number(entry.slice(0, tab).split(' ')[2]);
    const rel = entry.slice(tab + 1);
    const seen = found.get(rel) ?? [];
    found.set(rel, [...seen, stage]);
  }
  return found;
};

// Files that are still unmerged: { path, stages, kind }. Stage 2 is the PR
// side and stage 3 the base side.
const conflictFiles = async (dir) => {
  const listed = await git(dir, ['ls-files', '-u', '-z']);
  const files = [];
  for (const [rel, stages] of parseStages(listed.stdout)) {
    stages.sort((left, right) => left - right);
    files.push({ path: rel, stages, kind: await kindOf(dir, rel, stages) });
  }
  return files.sort((left, right) => (left.path < right.path ? -1 : 1));
};

const mergeState = async (dir) => {
  const conflicts = await conflictFiles(dir);
  const merging = await mergePending(dir);
  const clean = conflicts.length === 0;
  return { dir, conflicts, merging, clean, upToDate: clean && !merging };
};

const fetchRef = async (top, remote, spec) => {
  const args = ['fetch', '--no-tags', '--refmap=', remote, spec];
  await git(top, args, 'cannot fetch from the remote');
};

const runMerge = async (dir, refs) => {
  const args = ['merge', '--no-commit', '--no-ff', refs.base];
  const merged = await probe(dir, args);
  const state = await mergeState(dir);
  if (merged.status !== 0 && state.clean) requireOk(merged, 'merge failed');
  return state;
};

const checkPull = (pull) => {
  checkName(pull.remote, 'remote');
  checkName(pull.base, 'branch');
  return refsFor(pull.host, pull.number);
};

const deleteRef = async (top, ref) => {
  const found = await probe(top, ['show-ref', '--verify', '--quiet', ref]);
  if (found.status !== 0) return '';
  const done = await probe(top, ['update-ref', '-d', ref]);
  return done.status === 0 ? '' : `cannot remove ${ref}`;
};

const removeWorktree = async (top, dir) => {
  if (!fs.existsSync(dir)) return '';
  await probe(dir, ['merge', '--abort']);
  await probe(top, ['worktree', 'remove', '--force', dir]);
  if (!fs.existsSync(dir)) return '';
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (error) {
    return `cannot remove ${dir}: ${error.code ?? error.message}`;
  }
  await probe(top, ['worktree', 'prune']);
  return '';
};

const removeBranch = async (top, branch) => {
  const exists = await branchExists(top, branch);
  if (!exists) return '';
  const done = await probe(top, ['branch', '-D', branch]);
  return done.status === 0 ? '' : `cannot remove ${branch}`;
};

// Undo a merge in progress, remove the worktree and the refs, and the branch
// unless `keepBranch` (a finished merge stays on it). Nothing is thrown: what
// could not be removed comes back in `errors`.
const cleanupMerge = async (top, number, options = {}) => {
  refuseWrites(options.readOnly);
  const refs = refsFor('github', number);
  const errors = [await removeWorktree(top, mergeDir(top, number))];
  for (const ref of [refs.head, refs.base]) {
    errors.push(await deleteRef(top, ref));
  }
  errors.push(await deleteRef(top, `refs/reslop/mr/${number}`));
  if (!options.keepBranch) errors.push(await removeBranch(top, refs.branch));
  return { errors: errors.filter(Boolean) };
};

const fetchAndMerge = async (top, pull, refs, dir) => {
  await fetchRef(top, pull.remote, `+${refs.source}:${refs.head}`);
  await fetchRef(top, pull.remote, `+refs/heads/${pull.base}:${refs.base}`);
  await git(top, ['worktree', 'add', '-b', refs.branch, dir, refs.head]);
  const state = await runMerge(dir, refs);
  return { ...state, refs };
};

// Fetch the head and the base of a pull request into refs/reslop/, make the
// worktree on reslop/pr-N and start the merge. The state tells which files
// conflict. Throws when an earlier resolution of the same pull request is
// still there: look for it with `leftovers` first. What was made is removed
// when a step fails.
const startMerge = async (top, pull, options = {}) => {
  refuseWrites(options.readOnly);
  const refs = checkPull(pull);
  const dir = mergeDir(top, pull.number);
  const taken = await branchExists(top, refs.branch);
  if (taken || fs.existsSync(dir)) {
    throw new Error(`${refs.branch} already exists`);
  }
  try {
    return await fetchAndMerge(top, pull, refs, dir);
  } catch (error) {
    await cleanupMerge(top, pull.number);
    throw error;
  }
};

const listNames = (root) => {
  try {
    return fs.readdirSync(root);
  } catch {
    return [];
  }
};

// Worktrees of earlier resolutions, kept by a crash or by a quit:
// { number, dir } by number
const leftovers = (top) => {
  const root = path.join(commonDirOf(top), WORK_DIR);
  const names = listNames(root);
  const found = [];
  for (const name of names) {
    const match = WORK_RE.exec(name);
    if (match) {
      found.push({ number: Number(match[1]), dir: path.join(root, name) });
    }
  }
  return found.sort((left, right) => left.number - right.number);
};

// The state of a worktree that is already there
const resumeMerge = async (top, number) => {
  const dir = mergeDir(top, number);
  if (!fs.existsSync(dir)) {
    throw new Error(`no merge of pull request ${number}`);
  }
  return mergeState(dir);
};

// The file as git left it, with its conflict markers
const readConflictFile = async (dir, rel) => {
  const buffer = await fs.promises.readFile(worktreeFile(dir, rel));
  if (!isText(buffer)) throw new Error(`not a text file: ${rel}`);
  return buffer.toString('utf8');
};

const stageFile = (dir, rel) => git(dir, ['add', '--', rel]);

// Save the edited text; the file is staged when no marker is left in it
const saveResolution = async (dir, rel, text, options = {}) => {
  refuseWrites(options.readOnly);
  await fs.promises.writeFile(worktreeFile(dir, rel), text);
  const staged = !hasConflicts(text);
  if (staged) await stageFile(dir, rel);
  return { staged };
};

// After an edit in another program: stage the file when it has no marker
const stageIfResolved = async (dir, rel, options = {}) => {
  refuseWrites(options.readOnly);
  const text = await readConflictFile(dir, rel);
  const staged = !hasConflicts(text);
  if (staged) await stageFile(dir, rel);
  return { staged, text };
};

const SIDES = {
  pr: { stage: 2, flag: '--ours' },
  base: { stage: 3, flag: '--theirs' },
};

// Take the whole file of one side, whatever its kind. A side that deleted the
// file deletes it.
const takeSide = async (dir, rel, side, options = {}) => {
  refuseWrites(options.readOnly);
  const chosen = SIDES[side];
  if (!chosen) throw new Error(`unknown side: ${side}`);
  const listed = await git(dir, ['ls-files', '-u', '-z', '--', rel]);
  const stages = parseStages(listed.stdout).get(rel) ?? [];
  if (!stages.length) throw new Error(`not in conflict: ${rel}`);
  if (!stages.includes(chosen.stage)) {
    await git(dir, ['rm', '-f', '--', rel]);
    return;
  }
  await git(dir, ['checkout', chosen.flag, '--', rel]);
  await stageFile(dir, rel);
};

// What the merge changes, to show before the commit: { status, path }
const changedFiles = async (dir) => {
  const args = ['diff', '--cached', '--name-status', '--no-renames', '-z'];
  const parts = (await git(dir, args)).stdout.split('\0').filter(Boolean);
  const files = [];
  for (let at = 0; at + 1 < parts.length; at += 2) {
    files.push({ status: parts[at], path: parts[at + 1] });
  }
  return files;
};

// The merge commit, with the message git made. Throws while a file is left.
const commitMerge = async (dir, options = {}) => {
  refuseWrites(options.readOnly);
  if ((await conflictFiles(dir)).length) throw new Error('conflicts are left');
  const pending = await mergePending(dir);
  if (!pending) throw new Error('nothing to commit');
  await git(dir, ['commit', '--no-edit']);
  return (await git(dir, ['rev-parse', 'HEAD'])).stdout.trim();
};

// Push the branch of the merge to `target` on the remote. A push that is not
// a fast forward is refused by the host; there is no force here.
const pushMerge = async (dir, push, options = {}) => {
  refuseWrites(options.readOnly);
  const { remote, target, base, number } = push;
  checkName(remote, 'remote');
  checkName(target, 'branch');
  if (target === base) throw new Error('not pushing to the base branch');
  const spec = `refs/heads/reslop/pr-${number}:refs/heads/${target}`;
  await git(dir, ['push', remote, spec], 'push failed');
};

module.exports = {
  refsFor,
  mergeDir,
  worktreeFile,
  startMerge,
  resumeMerge,
  leftovers,
  conflictFiles,
  readConflictFile,
  saveResolution,
  stageIfResolved,
  takeSide,
  changedFiles,
  commitMerge,
  pushMerge,
  cleanupMerge,
};
