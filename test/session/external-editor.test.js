'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { openDashboard, press, waitUntil } = require('../helpers.js');
const {
  ExternalEditor,
  buildCommand,
  run,
  tokenize,
} = require('../../lib/session/external-editor.js');

const { showFile } = require('../../lib/session/unit.js');

const NVIM = { program: 'nvim', command: '' };

const found = (name) => `/usr/bin/${name}`;

// What the file held when the program started: the folder is gone later
const snapshot = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

const open = async (t, prefs = NVIM, deps = {}) => {
  const { ui, repo, close } = await openDashboard();
  t.after(close);
  const order = [];
  const spawned = [];
  const exit = { code: 0, throws: null };
  const spawn = (cmd, args, options) => {
    order.push('spawn');
    if (exit.throws) throw exit.throws;
    const child = new EventEmitter();
    spawned.push({ cmd, args, options, seen: snapshot(args.at(-1)) });
    setImmediate(() => child.emit('close', exit.code, null));
    return child;
  };
  ui.external = new ExternalEditor(ui, { spawn, find: found, ...deps });
  ui.editorPrefs = prefs;
  const pause = ui.term.pause.bind(ui.term);
  const resume = ui.term.resume.bind(ui.term);
  ui.term.pause = () => {
    order.push('pause');
    pause();
  };
  ui.term.resume = () => {
    order.push('resume');
    resume();
  };
  const refresh = ui.lifecycle.refreshFromRepo.bind(ui.lifecycle);
  ui.lifecycle.refreshFromRepo = (extra) => {
    order.push('reload');
    return refresh(extra);
  };
  return { ui, repo, order, spawned, exit };
};

const settle = (ui) => ui.ops.idle();

const keyE = async (ui, pane) => {
  ui.nav.pane = pane;
  press(ui, 'e');
  await settle(ui);
};

test('tokenize splits on spaces and keeps quoted words whole', () => {
  assert.deepEqual(tokenize('nvim -u NONE'), ['nvim', '-u', 'NONE']);
  assert.deepEqual(tokenize('  code   -w '), ['code', '-w']);
  assert.deepEqual(tokenize('"my editor" --flag \'a b\' ""'), [
    'my editor',
    '--flag',
    'a b',
    '',
  ]);
  assert.deepEqual(tokenize('C:\\Tools\\vim.exe -u x'), [
    'C:\\Tools\\vim.exe',
    '-u',
    'x',
  ]);
  assert.deepEqual(tokenize(''), []);
  assert.deepEqual(tokenize(undefined), []);
});

test('buildCommand puts +line before the file for nvim and vim', () => {
  for (const program of ['nvim', 'vim']) {
    const prefs = { program, command: '' };
    const got = buildCommand(prefs, '/p/a.js', 12, { find: found });
    assert.equal(got.cmd, `/usr/bin/${program}`);
    assert.deepEqual(got.args, ['+12', '/p/a.js']);
    assert.equal(got.shell, false);
  }
});

test('buildCommand adds -R for a read-only view and -d for a change', () => {
  const options = { find: found, readOnly: true, diff: '/t/old/a.js' };
  const got = buildCommand(NVIM, '/t/new/a.js', 3, options);
  assert.deepEqual(got.args, [
    '-R',
    '-c',
    'wincmd l',
    '+3',
    '-d',
    '/t/old/a.js',
    '/t/new/a.js',
  ]);
  const plain = buildCommand(NVIM, '/p/a.js', 0, { find: found });
  assert.deepEqual(plain.args, ['/p/a.js']);
});

test('buildCommand runs a custom command with its words, +line, file', () => {
  const prefs = { program: 'custom', command: 'code -w "--folder uri"' };
  const got = buildCommand(prefs, '/p/a b.js', 7, { find: found });
  assert.equal(got.cmd, '/usr/bin/code');
  assert.deepEqual(got.args, ['-w', '--folder uri', '+7', '/p/a b.js']);
  const asked = [];
  const own = { program: 'custom', command: '/opt/ed/bin/ed -x' };
  const spy = buildCommand(own, 'f', 1, { find: (n) => asked.push(n) });
  assert.equal(spy.cmd, '/opt/ed/bin/ed');
  assert.deepEqual(asked, []);
});

test('buildCommand never adds -R or -d to a custom command', () => {
  const prefs = { program: 'custom', command: 'hx' };
  const options = { find: found, readOnly: true, diff: '/o' };
  const got = buildCommand(prefs, '/n/a.js', 2, options);
  assert.deepEqual(got.args, ['+2', '/n/a.js']);
});

test('buildCommand reports a program that is missing or not set', () => {
  const none = buildCommand(NVIM, 'f', 1, { find: () => '' });
  assert.deepEqual(none, { error: 'nvim not found' });
  const empty = { program: 'custom', command: '  ' };
  assert.deepEqual(buildCommand(empty, 'f', 1, {}), {
    error: 'no editor command',
  });
  const other = buildCommand({ program: 'built-in' }, 'f', 1, {});
  assert.deepEqual(other, { error: 'no editor command' });
});

test('buildCommand on Windows: spaces, separators and .cmd launchers', () => {
  const win = path.win32;
  const dir = win.join('C:', 'Program Files', 'Neovim', 'bin');
  const exe = win.join(dir, 'nvim.exe');
  const file = win.join('C:', 'My Project', 'src', 'a.js');
  const prefs = { program: 'nvim', command: '' };
  const options = { platform: 'win32', find: () => exe };
  const got = buildCommand(prefs, file, 4, options);
  assert.equal(got.cmd, exe);
  assert.deepEqual(got.args, ['+4', file]);
  assert.equal(got.shell, false);
  const cmd = win.join('C:', 'Tools', 'ed.cmd');
  const custom = { program: 'custom', command: `"${cmd}" --wait` };
  const launcher = buildCommand(custom, file, 4, { platform: 'win32' });
  assert.equal(launcher.cmd, cmd);
  assert.equal(launcher.shell, true);
  assert.deepEqual(launcher.args, ['--wait', '+4', file]);
  const posix = { program: 'custom', command: '/opt/ed.cmd' };
  assert.equal(
    buildCommand(posix, file, 4, { platform: 'linux' }).shell,
    false,
  );
});

test('buildCommand on POSIX keeps spaces and quotes in one argument', () => {
  const file = path.posix.join('/home', 'a b', 'it\u0027s.js');
  const options = { platform: 'linux', find: found };
  const got = buildCommand(NVIM, file, 1, options);
  assert.deepEqual(got.args, ['+1', file]);
});

test('run gives the terminal away and takes it back', async () => {
  const order = [];
  const ui = {
    term: {
      pause: () => order.push('pause'),
      resume: () => order.push('resume'),
    },
    lifecycle: { ignoreWatch: (ms) => order.push(`watch ${ms > 0}`) },
  };
  const spawn = () => {
    order.push('spawn');
    const child = new EventEmitter();
    setImmediate(() => child.emit('close', 3, null));
    return child;
  };
  const command = { cmd: 'nvim', args: ['a'], shell: false };
  const done = await run(ui, command, { spawn });
  assert.deepEqual(order, [
    'watch true',
    'pause',
    'spawn',
    'resume',
    'watch false',
  ]);
  assert.deepEqual(done, { code: 3, signal: null, error: null });
});

test('run takes the terminal back when the spawn throws', async () => {
  const order = [];
  const ui = {
    term: {
      pause: () => order.push('pause'),
      resume: () => order.push('resume'),
    },
    lifecycle: { ignoreWatch: () => {} },
  };
  const spawn = () => {
    throw new Error('boom');
  };
  const done = await run(ui, { cmd: 'x', args: [] }, { spawn });
  assert.deepEqual(order, ['pause', 'resume']);
  assert.equal(done.error.message, 'boom');
});

test('run takes the terminal back on an error or a kill', async () => {
  const ui = {
    term: { pause: () => {}, resume: () => {} },
    lifecycle: { ignoreWatch: () => {} },
  };
  const failing = () => {
    const child = new EventEmitter();
    setImmediate(() => child.emit('error', new Error('ENOENT')));
    return child;
  };
  const failed = await run(ui, { cmd: 'x', args: [] }, { spawn: failing });
  assert.equal(failed.error.message, 'ENOENT');
  const killed = () => {
    const child = new EventEmitter();
    setImmediate(() => child.emit('close', null, 'SIGKILL'));
    return child;
  };
  const gone = await run(ui, { cmd: 'x', args: [] }, { spawn: killed });
  assert.equal(gone.signal, 'SIGKILL');
});

test('e on the files screen edits the real file', async (t) => {
  const { ui, repo, order, spawned } = await open(t);
  await keyE(ui, 'files');
  assert.equal(spawned.length, 1);
  const call = spawned[0];
  assert.equal(call.cmd, '/usr/bin/nvim');
  assert.equal(call.options.stdio, 'inherit');
  const file = call.args.at(-1);
  assert.equal(
    fs.realpathSync(file),
    fs.realpathSync(path.join(repo.dir, 'lib/a.js')),
  );
  assert.match(call.args[0], /^\+\d+$/);
  assert.equal(call.args.includes('-R'), false);
  assert.deepEqual(order, ['pause', 'spawn', 'resume', 'reload']);
  assert.equal(ui.mode, 'review');
});

test('the order holds when the program exits with an error', async (t) => {
  const { ui, order, exit } = await open(t);
  exit.code = 2;
  await keyE(ui, 'files');
  assert.deepEqual(order, ['pause', 'spawn', 'resume', 'reload']);
  assert.equal(ui.status, 'nvim exited with code 2');
});

test('the order holds when the spawn throws', async (t) => {
  const { ui, order, exit } = await open(t);
  exit.throws = new Error('no such thing');
  await keyE(ui, 'files');
  assert.deepEqual(order, ['pause', 'spawn', 'resume', 'reload']);
  assert.equal(ui.status, 'nvim failed: no such thing');
  assert.equal(ui.term.paused, false);
});

test('a program that is not found falls back to built-in', async (t) => {
  const { ui, spawned, order } = await open(t, NVIM, { find: () => '' });
  ui.nav.pane = 'files';
  press(ui, 'e');
  assert.ok(await waitUntil(() => ui.mode === 'compose'));
  assert.equal(spawned.length, 0);
  assert.deepEqual(order, []);
  assert.equal(ui.status, 'nvim not found');
});

test('built-in leaves the built-in editor alone', async (t) => {
  const prefs = { program: 'built-in', command: '' };
  const { ui, spawned } = await open(t, prefs);
  ui.nav.pane = 'files';
  press(ui, 'e');
  assert.ok(await waitUntil(() => ui.mode === 'compose'));
  assert.equal(spawned.length, 0);
  assert.equal(ui.status, '');
});

test('e on a diff opens the file at the cursor line', async (t) => {
  const { ui, spawned, repo } = await open(t);
  ui.nav.unitLine = 2;
  await keyE(ui, 'diff');
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].args[0], '+3');
  assert.equal(
    fs.realpathSync(spawned[0].args.at(-1)),
    fs.realpathSync(path.join(repo.dir, 'lib/a.js')),
  );
});

test('e in the file view opens the line of the cursor', async (t) => {
  const { ui, spawned } = await open(t);
  await showFile(ui, ui.fileList()[0]);
  assert.equal(ui.nav.pane, 'unit');
  ui.nav.unitLine = 1;
  press(ui, 'e');
  await settle(ui);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].args[0], '+2');
});

test('read-only mode edits a copy with -R, not the file', async (t) => {
  const { ui, repo, spawned } = await open(t);
  ui.capabilities = { ...ui.capabilities, changes: false };
  ui.readOnly = true;
  const before = repo.read('lib/a.js');
  await keyE(ui, 'files');
  assert.equal(spawned.length, 1);
  const call = spawned[0];
  assert.equal(call.args[0], '-R');
  const file = call.args.at(-1);
  assert.equal(path.basename(file), 'a.js');
  assert.equal(file.startsWith(repo.dir), false);
  assert.equal(call.seen, before);
  assert.equal(fs.existsSync(file), false);
  assert.equal(repo.read('lib/a.js'), before);
});

test('a change that cannot be written edits a copy with -R', async (t) => {
  const { ui, repo, spawned } = await open(t);
  ui.capabilities = { ...ui.capabilities, changes: false };
  ui.readOnly = true;
  ui.nav.unitLine = 2;
  await keyE(ui, 'diff');
  assert.equal(spawned.length, 1);
  const args = spawned[0].args;
  assert.equal(args[0], '-R');
  assert.equal(args[1], '+3');
  const file = args.at(-1);
  assert.equal(path.basename(file), 'a.js');
  assert.equal(fs.existsSync(file), false);
  assert.equal(repo.read('lib/a.js'), 'one\ntwo\nthree\n');
});

test('the temporary folder goes when the program fails', async (t) => {
  const { ui, exit, spawned } = await open(t);
  ui.capabilities = { ...ui.capabilities, changes: false };
  exit.throws = new Error('nope');
  const seen = [];
  const make = ui.external.planFile.bind(ui.external);
  ui.external.planFile = async (target) => {
    const plan = await make(target);
    seen.push(plan.file);
    return plan;
  };
  await keyE(ui, 'diff');
  assert.equal(spawned.length, 0);
  assert.equal(seen.length, 1);
  assert.equal(fs.existsSync(path.dirname(seen[0])), false);
});

test('the disk watcher is told to wait while the program runs', async (t) => {
  const { ui, exit } = await open(t);
  const marks = [];
  const ignore = ui.lifecycle.ignoreWatch.bind(ui.lifecycle);
  ui.lifecycle.ignoreWatch = (ms) => {
    marks.push(ms);
    return ignore(ms);
  };
  exit.code = 0;
  await keyE(ui, 'files');
  assert.ok(marks[0] > 60 * 60 * 1000);
  assert.equal(marks.at(-1), 0);
  assert.ok(Date.now() >= ui.lifecycle.ignoreWatchUntil);
});

test('the file of a task is edited in the program', async (t) => {
  const { ui, spawned, repo } = await open(t);
  const handled = ui.external.editLocation({
    ok: true,
    rel: 'lib/a.js',
    line: 2,
  });
  assert.equal(handled, true);
  await settle(ui);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].args[0], '+2');
  assert.equal(
    fs.realpathSync(spawned[0].args.at(-1)),
    fs.realpathSync(path.join(repo.dir, 'lib/a.js')),
  );
});

test('a symbol of a task finds its line', async (t) => {
  const { ui, spawned } = await open(t);
  ui.external.editLocation({ ok: true, rel: 'lib/a.js', symbol: 'three' });
  await settle(ui);
  assert.equal(spawned[0].args[0], '+3');
});

test('a task file that is gone is named and nothing starts', async (t) => {
  const { ui, spawned } = await open(t);
  ui.external.editLocation({ ok: true, rel: 'lib/gone.js', line: 1 });
  await settle(ui);
  assert.equal(spawned.length, 0);
  assert.equal(ui.status, 'not found: lib/gone.js');
});

test('a task location uses built-in when no program is set', async (t) => {
  const prefs = { program: 'built-in', command: '' };
  const { ui } = await open(t, prefs);
  assert.equal(ui.external.editLocation({ ok: true, rel: 'lib/a.js' }), false);
});

test('the settings offer nvim and vim only when on PATH', async (t) => {
  const have = new Set(['nvim']);
  const { ui } = await open(t, NVIM, {
    find: (name) => (have.has(name) ? found(name) : ''),
  });
  assert.equal(ui.external.available('nvim'), true);
  assert.equal(ui.external.available('vim'), false);
  assert.equal(ui.external.available('custom'), true);
  assert.equal(ui.external.available('built-in'), true);
  have.clear();
  assert.equal(ui.external.available('nvim'), false);
});

test('planFile in read-only mode keeps extension and cleans up', async (t) => {
  const { ui } = await open(t);
  ui.capabilities = { ...ui.capabilities, changes: false };
  ui.readOnly = true;
  ui.reads.loadText = async () => 'def hello():\n    pass\n';
  const plan = await ui.external.planFile({
    kind: 'file',
    rel: 'src/module/sub file.py',
    line: 2,
  });
  assert.equal(plan.readOnly, true);
  assert.equal(plan.line, 2);
  assert.equal(path.extname(plan.file), '.py');
  assert.equal(path.basename(plan.file), 'sub file.py');
  assert.equal(fs.existsSync(plan.file), true);
  assert.equal(fs.readFileSync(plan.file, 'utf8'), 'def hello():\n    pass\n');
  plan.cleanup();
  assert.equal(fs.existsSync(plan.file), false);
  assert.equal(fs.existsSync(path.dirname(plan.file)), false);
});

test('planBlock respects target.line when provided', async (t) => {
  const { ui } = await open(t);
  ui.capabilities = { ...ui.capabilities, changes: false };
  ui.readOnly = true;
  const mockItem = {
    origin: 'unstaged',
    file: { oldPath: 'src/lib.js', newPath: 'src/lib.js' },
    hunk: {
      oldStart: 1,
      oldCount: 3,
      newStart: 1,
      newCount: 3,
      lines: [
        { type: 'ctx', text: 'a', blockId: 1 },
        { type: 'add', text: 'b', blockId: 1 },
        { type: 'ctx', text: 'c', blockId: 1 },
      ],
    },
    blockId: 1,
  };
  const plan = ui.external.planBlock(mockItem, { line: 55 });
  try {
    assert.equal(plan.line, 55);
    assert.equal(plan.readOnly, true);
    assert.equal(path.basename(plan.file), 'lib.js');
  } finally {
    plan.cleanup();
  }
});

test('built-in editor fallback lands on the cursor line', async (t) => {
  const prefs = { program: 'built-in', command: '' };
  const { ui } = await open(t, prefs);
  ui.nav.pane = 'unit';
  ui.nav.reviewPath = 'lib/a.js';
  ui.nav.unitLine = 2; // line 3 of lib/a.js ('three\n')
  press(ui, 'e');
  await settle(ui);
  assert.equal(ui.mode, 'compose');
  assert.equal(ui.composer.composeKind, 'file');
  // 'one\ntwo\nthree\n' -> line 1 starts at 0, line 2 at 4, line 3 at 8
  assert.equal(ui.composer.editor.cursor, 8);
});
