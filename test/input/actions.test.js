'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  actionFromKey,
  disabledActions,
} = require('../../lib/input/actions.js');

const FILE_VIEWS = ['diff', 'unit'];

test('j and k move the cursor line in a diff and in the file view', () => {
  for (const pane of FILE_VIEWS) {
    assert.equal(actionFromKey('j', pane), 'lineDown', pane);
    assert.equal(actionFromKey('k', pane), 'lineUp', pane);
  }
});

test('the up and down arrows go from file to file', () => {
  for (const pane of FILE_VIEWS) {
    assert.equal(actionFromKey('up', pane), 'prevFile', pane);
    assert.equal(actionFromKey('down', pane), 'nextFile', pane);
  }
});

test('left, right and p step the hunks of the file', () => {
  for (const pane of FILE_VIEWS) {
    assert.equal(actionFromKey('left', pane), 'prev', pane);
    assert.equal(actionFromKey('right', pane), 'next', pane);
    assert.equal(actionFromKey('p', pane), 'prev', pane);
  }
});

test('h and l mean nothing in the default keymap of a diff', () => {
  for (const pane of FILE_VIEWS) {
    assert.equal(actionFromKey('h', pane), null, pane);
    assert.equal(actionFromKey('l', pane), null, pane);
  }
});

test('the screens that list rows keep their keys', () => {
  for (const pane of ['files', 'commits', 'branches', 'npm']) {
    assert.equal(actionFromKey('up', pane), 'scrollUp', pane);
    assert.equal(actionFromKey('down', pane), 'scrollDown', pane);
    assert.equal(actionFromKey('j', pane), 'next', pane);
    assert.equal(actionFromKey('k', pane), 'prev', pane);
  }
});

test('the keys of the actions on a hunk stay as they were', () => {
  for (const pane of FILE_VIEWS) {
    assert.equal(actionFromKey('a', pane), 'add', pane);
    assert.equal(actionFromKey('u', pane), 'unstage', pane);
    assert.equal(actionFromKey('delete', pane), 'revert', pane);
    assert.equal(actionFromKey('ctrl-l', pane), 'lines', pane);
    assert.equal(actionFromKey('m', pane), 'layout', pane);
  }
});

test('the moves are never disabled, the layout only in the file view', () => {
  const item = {
    origin: 'unstaged',
    file: { newPath: 'a.js', oldPath: 'a.js' },
  };
  for (const pane of FILE_VIEWS) {
    const off = disabledActions(pane, item);
    for (const id of ['lineUp', 'lineDown', 'prevFile', 'nextFile']) {
      assert.ok(!off.includes(id), `${pane} ${id}`);
    }
  }
  assert.ok(!disabledActions('diff', item).includes('layout'));
  assert.ok(disabledActions('unit', item).includes('layout'));
});
