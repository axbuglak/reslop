'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { findBin } = require('../../lib/common/bin.js');
const { tempDir } = require('../helpers.js');

const makeBin = (dir, name) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, '#!/bin/sh\n');
  fs.chmodSync(file, 0o755);
  return file;
};

const fakePath = (...names) => {
  const dir = tempDir('reslop-bins-');
  const bins = {};
  for (const name of names) bins[name] = makeBin(dir, name);
  return { dir, bins, env: { PATH: dir } };
};

const HOUR_MS = 60 * 60 * 1000;

test('findBin returns the first executable on PATH', (t) => {
  const { dir, bins, env } = fakePath('claude');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(findBin('claude', env), bins.claude);
  assert.equal(findBin('missing', env), '');
  assert.equal(findBin('claude', { PATH: '' }), '');
  assert.equal(findBin('claude', {}), '');
  const added = makeBin(dir, 'missing');
  assert.equal(findBin('missing', env), added);
});

test('findBin searches the directories of PATH in order', (t) => {
  const first = fakePath('tool');
  const second = fakePath('tool', 'other');
  t.after(() => {
    fs.rmSync(first.dir, { recursive: true, force: true });
    fs.rmSync(second.dir, { recursive: true, force: true });
  });
  const env = { PATH: [first.dir, second.dir].join(path.delimiter) };
  assert.equal(findBin('tool', env), first.bins.tool);
  assert.equal(findBin('other', env), second.bins.other);
});

test('findBin ignores a directory with the name of the command', (t) => {
  const { dir, env } = fakePath();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'tool'));
  assert.equal(findBin('tool', env), '');
});

test(
  'findBin skips a file without the executable bit',
  { skip: process.platform === 'win32' && 'Windows has no executable bit' },
  (t) => {
    const { dir, bins, env } = fakePath('tool');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.chmodSync(bins.tool, 0o644);
    assert.equal(findBin('tool', env), '');
  },
);

test('a command is found by the name it has on disk on Windows', (t) => {
  const { dir, bins, env } = fakePath('kiro-cli.exe');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(findBin('kiro-cli', env, 'win32'), bins['kiro-cli.exe']);
  assert.equal(findBin('KIRO-CLI', env, 'win32'), bins['kiro-cli.exe']);
  assert.equal(findBin('kiro-cli', env, 'linux'), '');
});

test('a Windows shim wins over the extensionless file', (t) => {
  const names = ['some-tool', 'some-tool.cmd'];
  const { dir, bins, env } = fakePath(...names);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const found = findBin('some-tool', env, 'win32');
  assert.equal(found, bins['some-tool.cmd']);
});

test('a name with an extension of PATHEXT is not extended again', (t) => {
  const { dir, bins, env } = fakePath('tool.cmd', 'tool.cmd.exe');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(findBin('tool.cmd', env, 'win32'), bins['tool.cmd']);
  assert.equal(findBin('TOOL.CMD', env, 'win32'), bins['tool.cmd']);
});

test('PATHEXT picks the extensions on Windows', (t) => {
  const { dir, bins, env } = fakePath('tool.exe', 'tool.ps1');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const only = { ...env, PATHEXT: 'ps1' };
  assert.equal(findBin('tool', only, 'win32'), bins['tool.ps1']);
  const both = { ...env, PATHEXT: '.PS1;.EXE' };
  assert.equal(findBin('tool', both, 'win32'), bins['tool.ps1']);
  assert.equal(findBin('tool', { ...env, PATHEXT: '.CMD' }, 'win32'), '');
});

test('Windows spells the variable Path', (t) => {
  const { dir, bins } = fakePath('tool.exe');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const found = findBin('tool', { Path: dir }, 'win32');
  assert.equal(found, bins['tool.exe']);
});

test('a command added within one tick of the directory time is found', (t) => {
  const { dir, env } = fakePath('first');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tick = new Date();
  const keepTime = () => fs.utimesSync(dir, tick, tick);
  keepTime();
  assert.notEqual(findBin('first', env), '');
  assert.equal(findBin('second', env), '');
  const second = makeBin(dir, 'second');
  keepTime();
  assert.equal(findBin('second', env), second);
});

test('a listing of a settled directory is read again when it changes', (t) => {
  const { dir, env } = fakePath('first');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const past = (hours) => new Date(Date.now() - hours * HOUR_MS);
  const setTime = (hours) => fs.utimesSync(dir, past(hours), past(hours));
  setTime(2);
  assert.notEqual(findBin('first', env), '');
  assert.equal(findBin('second', env), '');
  const second = makeBin(dir, 'second');
  setTime(1);
  assert.equal(findBin('second', env), second);
});
