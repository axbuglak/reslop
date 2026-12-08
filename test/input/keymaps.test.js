'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const keymaps = require('../../lib/input/keymaps.js');
const { movedAction, baseKey, vimMove } = keymaps;
const actions = require('../../lib/input/actions.js');
const { actionLetter, buttonWord, actionFromKey } = actions;
const { layoutButtons } = require('../../lib/render/render.js');

const MOVED = ['npmLogs', 'packageLatest', 'agentAuth'];

test('the vim keymap moves the keys that l had to L', () => {
  for (const id of MOVED) {
    assert.equal(movedAction('vim', id).key, 'L', id);
    assert.equal(movedAction('vim', id).from, 'l', id);
    assert.equal(movedAction('default', id), null, id);
    assert.equal(movedAction(undefined, id), null, id);
  }
  assert.equal(movedAction('vim', 'commit'), null);
});

test('baseKey gives the default key of a moved key', () => {
  assert.equal(baseKey('vim', 'L'), 'l');
  assert.equal(baseKey('vim', 'a'), 'a');
  assert.equal(baseKey('default', 'L'), 'L');
  assert.equal(baseKey(undefined, 'L'), 'L');
});

test('vimMove maps h j k l and G, and nothing else', () => {
  assert.equal(vimMove('h'), 'left');
  assert.equal(vimMove('j'), 'down');
  assert.equal(vimMove('k'), 'up');
  assert.equal(vimMove('l'), 'right');
  assert.equal(vimMove('G'), 'end');
  assert.equal(vimMove('g'), null);
  assert.equal(vimMove('left'), null);
  assert.equal(vimMove('constructor'), null);
});

test('actionLetter and buttonWord follow the keymap', () => {
  for (const id of MOVED) {
    assert.equal(actionLetter(id), 'l', id);
    assert.equal(actionLetter(id, 'default'), 'l', id);
    assert.equal(actionLetter(id, 'vim'), 'L', id);
  }
  assert.equal(buttonWord('npmLogs'), 'cleanup');
  assert.equal(buttonWord('npmLogs', 'vim'), 'cLeanup');
  assert.equal(buttonWord('packageLatest', 'vim'), 'Latest');
  assert.equal(buttonWord('agentAuth', 'vim'), 'Login');
  assert.equal(actionLetter('commit', 'vim'), 'c');
});

test('the footer shows the keys of the active keymap', () => {
  const words = (keymap) =>
    layoutButtons(160, { extra: ['npmLogs'], tail: false, keymap })
      .parts.map((part) => part.label)
      .join(' ');
  assert.match(words('default'), /cleanup/);
  assert.match(words('vim'), /cLeanup/);
  const layout = layoutButtons(160, {
    extra: ['npmLogs'],
    tail: false,
    keymap: 'vim',
  });
  const logs = layout.parts.find((part) => part.id === 'npmLogs');
  assert.equal(logs.letter, 'L');
});

test('l is not bound to the theme in the default keymap', () => {
  assert.equal(actionFromKey('l', undefined), null);
  assert.equal(actionFromKey('l', 'dashboard'), null);
  assert.equal(actionFromKey('l', 'repos'), null);
  assert.equal(actionFromKey('l', 'npm'), 'npmLogs');
  assert.equal(actionFromKey('l', 'packages'), 'packageLatest');
  assert.equal(actionFromKey('l', 'agents'), 'agentAuth');
});
