'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { cutTokens, tokensText } = require('../../lib/highlight/highlight.js');

const TOKENS = [
  { text: 'const', style: 'keyword' },
  { text: ' x ', style: 'plain' },
  { text: '"abc"', style: 'string' },
];

test('cutTokens splits inside a token and keeps its style', () => {
  const { taken, rest } = cutTokens(TOKENS, 7);
  assert.deepEqual(taken, [
    { text: 'const', style: 'keyword' },
    { text: ' x', style: 'plain' },
  ]);
  assert.deepEqual(rest, [
    { text: ' ', style: 'plain' },
    { text: '"abc"', style: 'string' },
  ]);
});

test('cutTokens at a token boundary does not make an empty token', () => {
  const { taken, rest } = cutTokens(TOKENS, 5);
  assert.deepEqual(taken, [{ text: 'const', style: 'keyword' }]);
  assert.deepEqual(rest, TOKENS.slice(1));
});

test('cutTokens with nothing or too much', () => {
  const none = cutTokens(TOKENS, 0);
  assert.deepEqual(none.taken, []);
  assert.deepEqual(none.rest, TOKENS);
  const all = cutTokens(TOKENS, 100);
  assert.deepEqual(all.taken, TOKENS);
  assert.deepEqual(all.rest, []);
  assert.deepEqual(cutTokens([], 3), { taken: [], rest: [] });
});

test('cutTokens keeps the text and does not change its input', () => {
  const copy = structuredClone(TOKENS);
  const { taken, rest } = cutTokens(TOKENS, 9);
  assert.equal(tokensText(taken) + tokensText(rest), tokensText(TOKENS));
  assert.deepEqual(TOKENS, copy);
});

test('cutTokens keeps other properties of a token', () => {
  const { taken, rest } = cutTokens(
    [{ text: 'abcd', style: 'a', extra: 1 }],
    2,
  );
  assert.deepEqual(taken, [{ text: 'ab', style: 'a', extra: 1 }]);
  assert.deepEqual(rest, [{ text: 'cd', style: 'a', extra: 1 }]);
});
