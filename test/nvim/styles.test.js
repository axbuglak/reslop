'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { STYLES, styleOf } = require('../../lib/nvim/styles.js');
const { CODE_FG } = require('../../lib/term/ansi.js');

test('a known capture maps to its style id', () => {
  assert.equal(styleOf('keyword'), 'keyword');
  assert.equal(styleOf('string'), 'string');
  assert.equal(styleOf('comment'), 'comment');
  assert.equal(styleOf('keyword.function'), 'storage');
  assert.equal(styleOf('keyword.return'), 'control');
  assert.equal(styleOf('function.method'), 'method');
});

test('an unknown capture falls back by dropping its last part', () => {
  assert.equal(styleOf('keyword.function.lua'), 'storage');
  assert.equal(styleOf('keyword.operator'), 'keyword');
  assert.equal(styleOf('string.special.url'), 'string');
  assert.equal(styleOf('comment.documentation'), 'comment');
  assert.equal(styleOf('function.builtin.js'), 'function');
  assert.equal(styleOf('punctuation.bracket'), 'punct');
});

test('an explicit null and an unknown name leave the text as it was', () => {
  assert.equal(styleOf('markup.raw.block'), null);
  assert.equal(styleOf('markup.raw.block.js'), null);
  assert.equal(styleOf('nonsense'), null);
  assert.equal(styleOf('nonsense.keyword'), null);
  assert.equal(styleOf(''), null);
  assert.equal(styleOf(undefined), null);
});

test('names of Object.prototype are not styles', () => {
  assert.equal(styleOf('toString'), null);
  assert.equal(styleOf('hasOwnProperty'), null);
  assert.equal(styleOf('__proto__'), null);
});

test('every mapped style id exists in the theme code section', () => {
  const ids = Object.values(STYLES).filter((id) => id !== null);
  assert.ok(ids.length > 0);
  for (const id of ids) {
    assert.ok(Object.hasOwn(CODE_FG, id), `${id} is not a code style`);
  }
});
