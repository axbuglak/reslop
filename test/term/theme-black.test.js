'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { PALETTES } = require('../../lib/term/ansi.js');

const { ui } = PALETTES.black;

const MIN_CONTRAST = 3;
const MAX_FLAT_LUMINANCE = 0.02;

const BIG_SURFACES = [
  'ctxBg',
  'lineNoBg',
  'chromeBg',
  'headerBg',
  'dashBg',
  'dashTileBg',
  'dashRowBg',
  'noteBg',
  'splitGutterBg',
];

// Every text color that is painted on a given background
const PAIRS = [
  ['ctxFg', 'ctxBg'],
  ['mutedFg', 'ctxBg'],
  ['chromeFg', 'ctxBg'],
  ['shaFg', 'ctxBg'],
  ['warnFg', 'ctxBg'],
  ['errorFg', 'ctxBg'],
  ['lineNoFg', 'lineNoBg'],
  ['delLineFg', 'delLineBg'],
  ['delCharFg', 'delCharBg'],
  ['addLineFg', 'addLineBg'],
  ['addCharFg', 'addCharBg'],
  ['stagedDelLineFg', 'stagedDelLineBg'],
  ['stagedDelCharFg', 'stagedDelCharBg'],
  ['stagedAddLineFg', 'stagedAddLineBg'],
  ['stagedAddCharFg', 'stagedAddCharBg'],
  ['headerFg', 'headerBg'],
  ['headerChromeFg', 'headerBg'],
  ['headerRepoFg', 'headerBg'],
  ['headerDirFg', 'headerBg'],
  ['headerSlashFg', 'headerBg'],
  ['headerFileFg', 'headerBg'],
  ['chromeFg', 'chromeBg'],
  ['mutedFg', 'chromeBg'],
  ['warnFg', 'chromeBg'],
  ['shaFg', 'chromeBg'],
  ['buttonHotFg', 'chromeBg'],
  ['chromeFg', 'noteBg'],
  ['popupFg', 'popupBg'],
  ['popupFg', 'popupHotBg'],
  ['popupDisabledFg', 'popupBg'],
  ['buttonHotFg', 'popupHotBg'],
  ['buttonFg', 'buttonBg'],
  ['buttonHotFg', 'buttonBg'],
  ['chromeFg', 'buttonBg'],
  ['mutedFg', 'buttonBg'],
  ['shaFg', 'buttonBg'],
  ['mutedFg', 'currentBg'],
  ['headerFg', 'currentBg'],
  ['addLineFg', 'currentBg'],
  ['delLineFg', 'currentBg'],
  ['shaDarkFg', 'currentBg'],
  ['commitCurrentFg', 'commitCurrentBg'],
  ['shaDarkFg', 'commitCurrentBg'],
  ['checkFg', 'checkBg'],
  ['chromeFg', 'checkBg'],
  ['warnFg', 'checkBg'],
  ['checkDoneFg', 'checkDoneBg'],
  ['dashHeadMuted', 'dashHeadBg'],
  ['dashCaptionFg', 'dashHeadBg'],
  ['dashDelFg', 'dashHeadBg'],
  ['dashKeyFg', 'dashHeadBg'],
  ['taskHeadFg', 'taskHeadBg'],
  ['chromeFg', 'taskHeadBg'],
  ['searchFg', 'searchBg'],
  ['searchOnFg', 'searchOnBg'],
  ['heatFg', 'heat1'],
  ['heatFg', 'heat2'],
  ['heatFg', 'heat3'],
  ['heatFg', 'heat4'],
  ['heatBlinkFg', 'heatBlink'],
  ['chromeFg', 'dashTileBg'],
  ['dashCaptionFg', 'dashRowBg'],
];

const lin = (value) => {
  const part = value / 255;
  if (part <= 0.03928) return part / 12.92;
  return ((part + 0.055) / 1.055) ** 2.4;
};

const luminance = ([r, g, b]) =>
  0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

const contrast = (one, two) => {
  const a = luminance(one);
  const b = luminance(two);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

test('the black theme has no light surface behind large areas', () => {
  for (const key of BIG_SURFACES) {
    const rgb = ui[key];
    const flat = rgb.every((channel) => channel === 0);
    assert.ok(flat || luminance(rgb) < MAX_FLAT_LUMINANCE, key);
  }
});

test('the big surfaces of the black theme are pure black', () => {
  for (const key of BIG_SURFACES) {
    assert.deepEqual(ui[key], [0, 0, 0], key);
  }
  for (const key of ['dashDimTileBg', 'dashDimRowBg']) {
    assert.deepEqual(ui[key], [0, 0, 0], key);
  }
});

test('every raised surface of the black theme stays dark', () => {
  const raised = [
    'buttonBg',
    'popupBg',
    'popupHotBg',
    'currentBg',
    'commitCurrentBg',
    'checkBg',
    'checkDoneBg',
    'dashHeadBg',
    'dashDimHeadBg',
    'taskHeadBg',
    'searchBg',
    'delLineBg',
    'addLineBg',
    'delCharBg',
    'addCharBg',
    'stagedDelLineBg',
    'stagedDelCharBg',
    'stagedAddLineBg',
    'stagedAddCharBg',
  ];
  for (const key of raised) {
    assert.ok(Math.max(...ui[key]) <= 0x40, key);
  }
});

test('text on a surface of the black theme is readable', () => {
  for (const [front, back] of PAIRS) {
    assert.ok(ui[front], front);
    assert.ok(ui[back], back);
    const ratio = contrast(ui[front], ui[back]);
    assert.ok(ratio >= MIN_CONTRAST, `${front} on ${back}: ${ratio}`);
  }
});

test('code colors of the black theme read on black', () => {
  const { code, logCols } = PALETTES.black;
  for (const [name, rgb] of Object.entries(code)) {
    const ratio = contrast(rgb, ui.ctxBg);
    assert.ok(ratio >= MIN_CONTRAST, `${name}: ${ratio}`);
  }
  for (const rgb of logCols) {
    assert.ok(contrast(rgb, ui.ctxBg) >= MIN_CONTRAST);
  }
});
