'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const prs = require('../../lib/render/prs.js');
const { paintBodyPrs, paintPrRow, layoutOf } = prs;
const { stripAnsi, visibleWidth } = require('../../lib/term/ansi.js');

const NOW = Date.UTC(2026, 0, 10);

const row = (extra = {}) => ({
  id: 1,
  number: 7,
  title: 'Fix the parser',
  author: 'ada',
  head: 'fix',
  base: 'main',
  draft: false,
  state: 'open',
  updated: NOW - 3600 * 1000,
  url: 'https://example.test/pr/7',
  conflict: 'clean',
  host: 'github',
  fork: false,
  headRepo: 'o/r',
  ...extra,
});

const plainRow = (item, width, rows = [item]) => {
  const layout = layoutOf(rows, NOW, width);
  return paintPrRow(item, layout, width, false, false);
};

const view = (data) => ({
  prs: { cursor: 0, more: false, now: NOW, filter: 'open', ...data },
  listScroll: 0,
});

const bodyText = (data, width = 100, height = 10) => {
  const out = paintBodyPrs(view(data), width, false, height, 1);
  return out.body.map((line) => stripAnsi(line));
};

test('a row fills the width and shows its parts', () => {
  const text = plainRow(row(), 100);
  assert.equal(visibleWidth(text), 100);
  assert.match(text, /#7/);
  assert.match(text, /Fix the parser/);
  assert.match(text, /ada/);
  assert.match(text, /fix → main/);
  assert.match(text, /open/);
  assert.match(text, /clean/);
});

test('a draft shows draft instead of open', () => {
  const text = plainRow(row({ draft: true }), 100);
  assert.match(text, /draft/);
  assert.doesNotMatch(text, /open/);
});

test('a fork head is named with its owner', () => {
  const item = row({ fork: true, headRepo: 'bob/r' });
  assert.match(plainRow(item, 100), /bob:fix → main/);
});

test('only an open pull request shows a conflict', () => {
  const merged = plainRow(row({ state: 'merged', conflict: 'conflicts' }), 100);
  assert.doesNotMatch(merged, /conflicts/);
  const open = plainRow(row({ conflict: 'conflicts' }), 100);
  assert.match(open, /conflicts/);
});

test('a conflict value that is not known reads unknown', () => {
  assert.match(plainRow(row({ conflict: 'odd' }), 100), /unknown/);
});

test('a narrow row drops the branches first and keeps the title', () => {
  const text = plainRow(row(), 50);
  assert.equal(visibleWidth(text), 50);
  assert.doesNotMatch(text, /→/);
  assert.match(text, /Fix the parser/);
});

test('a very narrow row drops author and state too', () => {
  const text = plainRow(row(), 36);
  assert.equal(visibleWidth(text), 36);
  assert.doesNotMatch(text, /ada/);
  assert.doesNotMatch(text, /→/);
});

test('numbers line up when they have different lengths', () => {
  const rows = [row({ number: 7 }), row({ number: 1234 })];
  const first = plainRow(rows[0], 100, rows);
  const second = plainRow(rows[1], 100, rows);
  assert.equal(first.indexOf('Fix'), second.indexOf('Fix'));
});

test('a long title is cut to the width', () => {
  const item = row({ title: 'x'.repeat(300) });
  assert.equal(visibleWidth(plainRow(item, 80)), 80);
});

test('the list shows one line per row', () => {
  const rows = [row(), row({ number: 8, title: 'Second' })];
  const lines = bodyText({ rows, loaded: true });
  assert.ok(lines.some((line) => line.includes('#7')));
  assert.ok(lines.some((line) => line.includes('#8')));
});

test('the loading notice is shown while the list is read', () => {
  const lines = bodyText({ rows: [], loading: true });
  assert.ok(lines.some((line) => line.includes('loading')));
});

test('a message replaces an empty list', () => {
  const lines = bodyText({ rows: [], message: 'no token' });
  assert.ok(lines.some((line) => line.includes('no token')));
});

test('an empty list says which state has nothing', () => {
  const closed = bodyText({ rows: [], loaded: true, filter: 'closed' });
  assert.ok(closed.some((line) => line.includes('no closed pull requests')));
  const all = bodyText({ rows: [], loaded: true, filter: 'all' });
  assert.ok(all.some((line) => line.includes('no pull requests')));
});

test('a list cut by the limit says how many are shown', () => {
  const lines = bodyText({ rows: [row()], loaded: true, more: true });
  assert.ok(lines.some((line) => line.includes('(1 shown)')));
});

test('the more line is left out on a very short screen', () => {
  const lines = bodyText({ rows: [row()], loaded: true, more: true }, 100, 3);
  assert.ok(!lines.some((line) => line.includes('shown')));
});

test('without prs data the page is blank', () => {
  const out = paintBodyPrs({ prs: null }, 80, false, 4, 1);
  assert.equal(out.body.length, 4);
});
