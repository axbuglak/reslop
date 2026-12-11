'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { sampleHunk, reviewView, openDashboard } = require('../helpers.js');
const render = require('../../lib/render/render.js');
const ansi = require('../../lib/term/ansi.js');

const { badgeColors } = require('../../lib/render/icons.js');

const MAX_CHANNEL = 0x40;
// File-type chips (`js`, `ts`) keep their own colors in every theme
const BADGE_TONES = ['yellow', 'blue', 'orange', 'purple', 'magenta', 'cyan'];
const BADGE_BGS = BADGE_TONES.map((tone) => badgeColors(tone).bg.join(';'));
const BG_RE = /48;2;(\d+);(\d+);(\d+)m/g;

const backgrounds = (text) =>
  [...text.matchAll(BG_RE)].map((found) => found.slice(1, 4).map(Number));

const brightest = (text) => {
  const all = backgrounds(text);
  assert.ok(all.length > 0);
  return Math.max(...all.map((rgb) => Math.max(...rgb)));
};

const diffView = (origin) =>
  reviewView({
    origin,
    file: { newPath: 'f.js', oldPath: 'f.js', isBinary: false },
    hunk: sampleHunk([
      { type: 'ctx', text: 'keep', noNl: false, blockId: -1 },
      { type: 'del', text: 'const a = 1;', noNl: false, blockId: 0 },
      { type: 'add', text: 'const b = 2;', noNl: false, blockId: 0 },
    ]),
    blockId: 0,
  });

test('a diff frame in the black theme has no light background', () => {
  try {
    ansi.setTheme('black');
    for (const origin of ['unstaged', 'staged']) {
      const frame = render.renderFrame(diffView(origin), {
        width: 80,
        height: 16,
        color: true,
      });
      assert.ok(brightest(frame.text) <= MAX_CHANNEL, origin);
      assert.ok(frame.text.includes(ansi.bg([0, 0, 0])), origin);
    }
  } finally {
    ansi.setTheme('dark');
  }
});

test('a diff frame in the black theme paints a near black header bar', () => {
  try {
    ansi.setTheme('black');
    const frame = render.renderFrame(diffView('unstaged'), {
      width: 80,
      height: 16,
      color: true,
    });
    const { headerBg, headerRepoFg } = ansi.THEME;
    const bar = frame.rows.find((row) => row.includes(ansi.bg(headerBg)));
    assert.ok(bar);
    assert.ok(Math.max(...headerBg) > 0);
    assert.ok(Math.max(...headerBg) <= 0x20);
    assert.ok(Math.min(...headerRepoFg) > 0xc0);
  } finally {
    ansi.setTheme('dark');
  }
});

test('a dashboard in the black theme has no light background', async () => {
  const { ui, close } = await openDashboard();
  try {
    ansi.setTheme('black');
    ui.color = true;
    ui.draw();
    const text = ui.lastFrame.rows.join('\n');
    const light = backgrounds(text).filter(
      (rgb) =>
        Math.max(...rgb) > MAX_CHANNEL && !BADGE_BGS.includes(rgb.join(';')),
    );
    assert.deepEqual(light, []);
    assert.ok(text.includes(ansi.bg([0, 0, 0])));
  } finally {
    ansi.setTheme('dark');
    await close();
  }
});
