'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const {
  chooseTerminal,
  openReslop,
  quoteWord,
} = require('../lib/open-terminal.js');

const POSIX_CWD = '/work/my app';
const WIN_CWD = 'C:\\work\\my app';

const fakeSpawn = (code = 0, failure = null) => {
  const calls = [];
  const spawn = (cmd, args, options) => {
    calls.push({ cmd, args, options });
    const child = new EventEmitter();
    setImmediate(() => {
      if (failure) child.emit('error', failure);
      else child.emit('close', code);
    });
    return child;
  };
  return { spawn, calls };
};

test('inside tmux a pane runs reslop in the folder', () => {
  const env = { TMUX: '/tmp/tmux-501/default,1,0' };
  const choice = chooseTerminal({ cwd: POSIX_CWD, env, platform: 'linux' });
  assert.equal(choice.where, 'tmux');
  assert.equal(choice.cmd, 'tmux');
  assert.deepEqual(choice.args, [
    'split-window',
    '-h',
    '-c',
    POSIX_CWD,
    'reslop',
  ]);
});

test('tmux wins over macOS', () => {
  const env = { TMUX: 'x' };
  const choice = chooseTerminal({ cwd: '/w', env, platform: 'darwin' });
  assert.equal(choice.where, 'tmux');
});

test('on macOS a Terminal window runs reslop in the folder', () => {
  const options = { cwd: POSIX_CWD, env: {}, platform: 'darwin' };
  const choice = chooseTerminal({ ...options, args: ['-r', 'HEAD~1'] });
  assert.equal(choice.where, 'macos');
  assert.equal(choice.cmd, 'osascript');
  const line = `cd '/work/my app' && reslop -r 'HEAD~1'`;
  assert.equal(choice.args.at(-1), line);
  assert.ok(choice.args.includes('do script (item 1 of argv)'));
});

test('a quote in the folder cannot end the quoting', () => {
  const cwd = `/work/it's; rm -rf x`;
  const options = { cwd, env: {}, platform: 'darwin' };
  const line = chooseTerminal(options).args.at(-1);
  assert.equal(line, `cd '/work/it'\\''s; rm -rf x' && reslop`);
  assert.equal(quoteWord(`a'b`), `'a'\\''b'`);
  assert.equal(quoteWord('a b'), `'a b'`);
  assert.equal(quoteWord('src/a.js'), 'src/a.js');
});

test('elsewhere the line to type is printed', () => {
  const options = { cwd: '/w', env: {}, args: ['src'] };
  for (const platform of ['linux', 'win32', 'freebsd']) {
    const choice = chooseTerminal({ ...options, platform });
    assert.deepEqual(choice, { where: 'print', line: '! reslop src' });
  }
});

test('an empty TMUX counts as outside tmux', () => {
  const choice = chooseTerminal({
    cwd: '/w',
    env: { TMUX: '' },
    platform: 'linux',
  });
  assert.equal(choice.where, 'print');
});

test('folders in the syntax of another system are carried as text', () => {
  const env = { TMUX: '1' };
  const posix = chooseTerminal({ cwd: path.posix.join('/a', 'b'), env });
  assert.equal(posix.args[3], '/a/b');
  const win = chooseTerminal({ cwd: WIN_CWD, env });
  assert.equal(win.args[3], WIN_CWD);
});

test('openReslop runs the chosen program without a shell', async () => {
  const { spawn, calls } = fakeSpawn(0);
  const env = { TMUX: '1' };
  const done = await openReslop({ cwd: '/w', env, platform: 'linux', spawn });
  assert.equal(done.where, 'tmux');
  assert.equal(done.error, undefined);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'tmux');
  assert.equal(calls[0].options.stdio, 'ignore');
  assert.notEqual(calls[0].options.shell, true);
});

test('openReslop spawns nothing when it can only print', async () => {
  const { spawn, calls } = fakeSpawn(0);
  const options = { cwd: '/w', env: {}, platform: 'linux', spawn };
  const done = await openReslop({ ...options, args: ['HEAD'] });
  assert.equal(calls.length, 0);
  assert.deepEqual(done, { where: 'print', message: '! reslop HEAD' });
});

test('a failed window falls back to the line to type', async () => {
  const { spawn } = fakeSpawn(0, new Error('ENOENT'));
  const env = { TMUX: '1' };
  const options = { cwd: '/w', env, platform: 'linux', spawn };
  const done = await openReslop({ ...options, args: ['a.js'] });
  assert.equal(done.where, 'print');
  assert.equal(done.message, '! reslop a.js');
  assert.match(done.error, /tmux failed: ENOENT/);
});

test('a non-zero exit and a throwing spawn also fall back', async () => {
  const bad = fakeSpawn(3);
  const base = { cwd: '/w', env: {}, platform: 'darwin' };
  const exited = await openReslop({ ...base, spawn: bad.spawn });
  assert.equal(exited.where, 'print');
  assert.match(exited.error, /osascript exited with code 3/);
  const thrown = await openReslop({
    ...base,
    spawn: () => {
      throw new Error('boom');
    },
  });
  assert.equal(thrown.where, 'print');
  assert.match(thrown.error, /osascript failed: boom/);
});
