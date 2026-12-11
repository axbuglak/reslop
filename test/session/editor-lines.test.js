'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { makeRepo, tempDir, removeTree } = require('../helpers.js');
const { openRepoSession, sink, press } = require('../helpers.js');
const { stopSession } = require('../helpers.js');
const {
  ExternalEditor,
  buildCommand,
} = require('../../lib/session/external-editor.js');
const { showFile } = require('../../lib/session/unit.js');

const NVIM = { program: 'nvim', command: '' };
const found = (name) => `/usr/bin/${name}`;

const BASE = 'l1\nAAA\nl3\nBBB\nl5\nCCC\nl7\n';
const EDIT = 'l1\naaa\nl3\nbbb\nl5\nccc\nl7\n';

const numbered = (count) =>
  Array.from({ length: count }, (_, index) => `L${index + 1}`);
const BIG = `${numbered(20).join('\n')}\n`;
const BIG_EDIT = BIG.replace('L10', 'X10');

const snapshot = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

// A session on a repository whose files are committed and then changed, with
// an editor that records what it was started with and what the files held
const withEditor = async (t, files, change, options = {}) => {
  const repo = makeRepo();
  for (const [rel, text] of Object.entries(files)) repo.write(rel, text);
  repo.git(['add', '.']);
  repo.git(['commit', '-m', 'init']);
  change(repo);
  const session = await openRepoSession(repo.dir, {
    stdout: sink(),
    startPane: 'diff',
    ...options,
  });
  t.after(() => {
    stopSession(session);
    repo.cleanup();
  });
  const calls = [];
  const spawn = (cmd, args) => {
    const child = new EventEmitter();
    const at = args.indexOf('-d');
    const old = at < 0 ? null : snapshot(args[at + 1]);
    calls.push({ args, text: snapshot(args.at(-1)), old });
    setImmediate(() => child.emit('close', 0, null));
    return child;
  };
  session.external = new ExternalEditor(session, { spawn, find: found });
  session.editorPrefs = NVIM;
  return { repo, session, calls };
};

const keys = async (session, ...list) => {
  for (const key of list) {
    press(session, key);
    await session.ops.idle();
  }
};

const lineOf = (text, at) => text.split('\n')[at - 1];

const edited = (t) =>
  withEditor(t, { 'f.txt': BASE }, (r) => r.write('f.txt', EDIT));

test('e on the second change opens the real file at its line', async (t) => {
  const { repo, session, calls } = await edited(t);
  await keys(session, 'right', 'e');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args[0], '+4');
  const file = calls[0].args.at(-1);
  const real = fs.realpathSync(path.join(repo.dir, 'f.txt'));
  assert.equal(fs.realpathSync(file), real);
  assert.equal(lineOf(EDIT, 4), 'bbb');
});

test('e on a staged change opens the file at its line', async (t) => {
  const { repo, session, calls } = await withEditor(
    t,
    { 'f.txt': BASE },
    (r) => {
      r.write('f.txt', EDIT);
      r.git(['add', 'f.txt']);
    },
  );
  assert.equal(session.current().origin, 'staged');
  await keys(session, 'right', 'right', 'e');
  assert.equal(calls.length, 1);
  const { args, text } = calls[0];
  assert.deepEqual(args.slice(0, 1), ['+6']);
  assert.equal(lineOf(text, 6), 'ccc');
  assert.equal(repo.read('f.txt'), EDIT);
});

test('read-only mode opens the copy at the line of the hunk', async (t) => {
  const { session, calls } = await withEditor(
    t,
    { 'f.txt': BIG },
    (r) => r.write('f.txt', BIG_EDIT),
    { readOnly: true },
  );
  await keys(session, 'e');
  assert.equal(calls.length, 1);
  const { args, text } = calls[0];
  assert.deepEqual(args.slice(0, 2), ['-R', '+10']);
  assert.equal(lineOf(text, 10), 'X10');
});

test('a change that can be written opens the file at its line', async (t) => {
  const { session, calls } = await withEditor(t, { 'f.txt': BIG }, (r) =>
    r.write('f.txt', BIG_EDIT),
  );
  await keys(session, 'e');
  assert.equal(calls[0].args[0], '+10');
  assert.equal(calls[0].args.includes('-d'), false);
  assert.equal(lineOf(BIG_EDIT, 10), 'X10');
});

test('an untracked file opens at line 1', async (t) => {
  const { repo, session, calls } = await withEditor(t, { 'f.txt': BASE }, (r) =>
    r.write('n.txt', 'x\ny\n'),
  );
  assert.equal(session.current().file.newPath, 'n.txt');
  await keys(session, 'e');
  assert.equal(calls[0].args[0], '+1');
  const file = calls[0].args.at(-1);
  const real = fs.realpathSync(path.join(repo.dir, 'n.txt'));
  assert.equal(fs.realpathSync(file), real);
});

const gone = (t) =>
  withEditor(t, { 'f.txt': BASE }, (r) => fs.rmSync(path.join(r.dir, 'f.txt')));

const assertDeletedCopy = (call) => {
  assert.deepEqual(call.args.slice(0, 4), ['-R', '-c', 'wincmd l', '+1']);
  assert.equal(call.old, BASE);
  assert.equal(call.text, '');
};

test('e on a deleted file shows what was removed at line 1', async (t) => {
  const { repo, session, calls } = await gone(t);
  assert.equal(session.current().file.isDeleted, true);
  await keys(session, 'e');
  assert.equal(calls.length, 1);
  assertDeletedCopy(calls[0]);
  assert.equal(repo.exists('f.txt'), false);
});

test('e on a deleted file in the file list does the same', async (t) => {
  const { session, calls } = await gone(t);
  session.nav.pane = 'files';
  await keys(session, 'e');
  assert.equal(calls.length, 1);
  assertDeletedCopy(calls[0]);
});

test('e on a deleted file in the file view does the same', async (t) => {
  const { session, calls } = await gone(t);
  await showFile(session, session.fileList()[0]);
  assert.equal(session.nav.pane, 'unit');
  await keys(session, 'e');
  assert.equal(calls.length, 1);
  assertDeletedCopy(calls[0]);
});

const nvimOnPath = () => {
  const probe = spawnSync('nvim', ['--version'], { windowsHide: true });
  return !probe.error && probe.status === 0;
};

// Starts `nvim` without a screen on a command and tells where the cursor was
// when it had loaded the files, as `name:line`
const cursorAfter = (dir, command) => {
  const out = path.join(dir, 'cursor.txt');
  const quoted = out.replaceAll(`'`, `''`);
  const where = `fnamemodify(bufname('%'), ':t') . ':' . line('.')`;
  const args = ['--headless', '-u', 'NONE', ...command.args];
  args.push('-c', `call writefile([${where}], '${quoted}')`, '-c', 'qa!');
  const result = spawnSync(command.cmd, args, {
    windowsHide: true,
    stdio: 'ignore',
    timeout: 20000,
  });
  assert.equal(result.status, 0);
  return fs.readFileSync(out, 'utf8').trim();
};

test('e in diff with cursor moved opens file at cursor line', async (t) => {
  const { session, calls } = await withEditor(t, { 'f.txt': BIG }, (r) =>
    r.write('f.txt', BIG_EDIT),
  );
  session.nav.unitLine = 0;
  // start at line 1; navigate with j (down) and k (up)
  await keys(session, 'j', 'j', 'j', 'j', 'k', 'e');
  assert.equal(calls.length, 1);
  // moved down 4 lines (1 -> 5) and up 1 line (5 -> 4) -> line 4
  assert.equal(calls[0].args[0], '+4');
});

test('e in commit view opens read-only copy at cursor line', async (t) => {
  let sha = '';
  const { session, calls } = await withEditor(
    t,
    { 'f.txt': BIG },
    (r) => {
      r.write('f.txt', BIG_EDIT);
      r.git(['add', 'f.txt']);
      r.git(['commit', '-m', 'second commit']);
      sha = r.git(['rev-parse', 'HEAD']).trim();
    },
    {
      get rev() {
        return sha;
      },
      get revShort() {
        return sha.slice(0, 7);
      },
    },
  );
  session.nav.unitLine = 9; // line 10
  await keys(session, 'e');
  assert.equal(calls.length, 1);
  const { args, text } = calls[0];
  assert.deepEqual(args.slice(0, 2), ['-R', '+10']);
  assert.equal(lineOf(text, 10), 'X10');
  const openedFile = args.at(-1);
  assert.equal(path.extname(openedFile), '.txt');
  assert.equal(fs.existsSync(openedFile), false);
});

test('nvim puts the cursor on the line that +N names', async (t) => {
  if (!nvimOnPath()) {
    t.skip('nvim is not on the PATH');
    return;
  }
  const dir = tempDir();
  t.after(() => removeTree(dir));
  const oldFile = path.join(dir, 'old.txt');
  const newFile = path.join(dir, 'new.txt');
  fs.writeFileSync(oldFile, `${numbered(10).join('\n')}\n`);
  fs.writeFileSync(newFile, `${numbered(12).join('\n')}\n`);
  const plain = buildCommand(NVIM, newFile, 7);
  assert.equal(cursorAfter(dir, plain), 'new.txt:7');
  const options = { readOnly: true, diff: oldFile };
  const diff = buildCommand(NVIM, newFile, 5, options);
  assert.equal(cursorAfter(dir, diff), 'new.txt:5');
  const far = buildCommand(NVIM, newFile, 99);
  assert.equal(cursorAfter(dir, far), 'new.txt:12');

  // Spaces and unicode in path
  const unicodeDir = path.join(dir, 'папка с пробелом');
  fs.mkdirSync(unicodeDir, { recursive: true });
  const unicodeFile = path.join(unicodeDir, 'файл tëst.txt');
  fs.writeFileSync(unicodeFile, `${numbered(15).join('\n')}\n`);
  const unicodeCmd = buildCommand(NVIM, unicodeFile, 9);
  assert.equal(cursorAfter(dir, unicodeCmd), 'файл tëst.txt:9');

  // CRLF line endings
  const crlfFile = path.join(dir, 'crlf.txt');
  fs.writeFileSync(crlfFile, `${numbered(8).join('\r\n')}\r\n`);
  const crlfCmd = buildCommand(NVIM, crlfFile, 4);
  assert.equal(cursorAfter(dir, crlfCmd), 'crlf.txt:4');
});
