'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const ansi = require('../../lib/term/ansi.js');
const { visibleWidth, bg, fg, stripAnsi } = ansi;
const render = require('../../lib/render/render.js');
const icons = require('../../lib/render/icons.js');
const { folderIcon, entryIcon, setIconMode } = icons;
const { fileMark, extMark, badgeColors, markFg } = icons;
const { filesBlock } = require('../../lib/render/dashboard-blocks.js');

const NAMES = [
  'a.js',
  'a.ts',
  'a.json',
  'a.md',
  'a.py',
  'a.java',
  'a.yml',
  'a.png',
  'package.json',
  'Dockerfile',
  '.gitignore',
  '.env',
  'LICENSE',
  'Makefile',
  'a.wasm',
  'notes',
  'a.sql',
  'a.rs',
  'lib/a.css',
];

const fileIcon = (rel) => fileMark(rel).text;

const extIcon = (key) => extMark(key).text;

test('file and folder icons take two columns', () => {
  // All tests run with the default nerd mode unless explicitly switched
  assert.equal(visibleWidth(folderIcon()), 2);
  for (const name of NAMES) {
    assert.equal(visibleWidth(fileIcon(name)), 2, name);
  }
  // In nerd mode, js/ts/json return nerd glyphs (width 2), not badge text
  assert.equal(visibleWidth(fileIcon('a.js')), 2);
  assert.equal(visibleWidth(fileIcon('lib/a.mjs')), 2);
  assert.equal(visibleWidth(fileIcon('a.ts')), 2);
  assert.equal(visibleWidth(fileIcon('a.json')), 2);
  // package.json has a nerd icon in nerd mode
  assert.equal(visibleWidth(fileIcon('package.json')), 2);
  assert.equal(extIcon('.js'), fileIcon('a.js'));
  assert.equal(extIcon('.md'), fileIcon('a.md'));
  assert.equal(extIcon('(none)'), fileIcon('notes'));
  assert.equal(visibleWidth(extIcon('.yml')), 2);
  assert.equal(visibleWidth(extIcon('.java')), 2);
  // tasks entry has a nerd icon in nerd mode
  assert.equal(visibleWidth(entryIcon({ kind: 'tasks', path: 'TODOs' })), 2);
});

test('emoji mode: file and folder icons take two columns', () => {
  try {
    setIconMode('emoji');
    assert.equal(visibleWidth(folderIcon()), 2);
    for (const name of NAMES) {
      assert.equal(visibleWidth(fileIcon(name)), 2, name);
    }
    assert.equal(fileIcon('a.js'), 'js');
    assert.equal(fileIcon('lib/a.mjs'), 'js');
    assert.equal(fileIcon('a.ts'), 'ts');
    assert.equal(fileIcon('a.json'), '{}');
    assert.equal(fileIcon('package.json'), '📦');
    assert.equal(extIcon('.js'), 'js');
    assert.equal(extIcon('.md'), fileIcon('a.md'));
    assert.equal(extIcon('(none)'), fileIcon('notes'));
    assert.equal(visibleWidth(extIcon('.yml')), 2);
    assert.equal(visibleWidth(extIcon('.java')), 2);
    assert.equal(entryIcon({ kind: 'tasks', path: 'TODOs' }), '📋');
  } finally {
    setIconMode('nerd');
  }
});

test('a language shares one tone and each tone has colors (emoji mode)', () => {
  try {
    setIconMode('emoji');
    const tone = (rel) => fileMark(rel).tone;
    assert.equal(tone('lib/a.mjs'), tone('a.js'));
    assert.equal(extMark('.tsx').tone, tone('a.ts'));
    assert.equal(tone('a.xml'), tone('a.json'));
    assert.notEqual(tone('a.js'), tone('a.ts'));
    assert.equal(tone('a.md'), '');
    assert.equal(badgeColors(''), null);
    for (const rel of [...NAMES, 'a.mjs', 'a.xml', 'a.cs', 'a.kt', 'a.go']) {
      const mark = fileMark(rel);
      if (!mark.tone) continue;
      const colors = badgeColors(mark.tone);
      assert.ok(colors, `${rel} has no colors for ${mark.tone}`);
      assert.notDeepEqual(colors.fg, colors.bg, rel);
    }
  } finally {
    setIconMode('nerd');
  }
});

test('nerd mode: icons have no badge tone, all widths are 2', () => {
  // nerd mode is the default; ensure it is active
  setIconMode('nerd');
  const tone = (rel) => fileMark(rel).tone;
  // Nerd icons carry '' tone (nerdColor instead)
  for (const rel of [...NAMES, 'a.mjs', 'a.xml', 'a.cs', 'a.kt', 'a.go']) {
    assert.equal(tone(rel), '', `${rel} should have no tone in nerd mode`);
    assert.equal(visibleWidth(fileIcon(rel)), 2, `${rel} width`);
  }
  assert.equal(badgeColors(''), null);
});

test('letter icons paint on a colored chip (emoji mode)', () => {
  try {
    setIconMode('emoji');
    const entry = (path, status, staged) => ({
      path,
      status,
      remaining: 1,
      staged,
      firstIndex: staged,
    });
    const files = [
      entry('a.js', 'unstaged', 0),
      entry('b.ts', 'staged', 1),
      entry('c.md', 'untracked', 0),
    ];
    const frame = render.renderFrame(
      {
        pane: 'files',
        files,
        fileCursor: 0,
        repoName: 'demo',
        counts: {},
        status: '',
        scroll: 0,
      },
      { width: 80, height: 10, color: true },
    );
    const row = (name) =>
      frame.rows.find((line) => stripAnsi(line).includes(name));
    const js = row('js a.js');
    const ts = row('ts b.ts');
    const md = row('c.md');
    const yellow = badgeColors('yellow');
    const blue = badgeColors('blue');
    assert.ok(js.includes(bg(yellow.bg)));
    assert.ok(js.includes(fg(yellow.fg)));
    assert.ok(ts.includes(bg(blue.bg)));
    assert.ok(ts.includes(fg(blue.fg)));
    assert.equal(md.includes(bg(yellow.bg)), false);
    assert.equal(md.includes(bg(blue.bg)), false);
  } finally {
    setIconMode('nerd');
  }
});

const listFrame = (names, color) => {
  const files = names.map((name, index) => ({
    path: name,
    status: 'unstaged',
    remaining: 1,
    staged: 0,
    firstIndex: index,
  }));
  return render.renderFrame(
    {
      pane: 'files',
      files,
      fileCursor: 0,
      repoName: 'demo',
      counts: {},
      status: '',
      scroll: 0,
    },
    { width: 80, height: 12, color },
  );
};

const nameColumns = (frame, names) =>
  names.map((name) => {
    const row = frame.rows.find((line) => stripAnsi(line).includes(name));
    assert.ok(row, name);
    const text = stripAnsi(row);
    return visibleWidth(text.slice(0, text.indexOf(name)));
  });

test('the file list keeps its columns in nerd and emoji mode', () => {
  const names = ['a.js', 'bb.py', 'cc.md', 'dd.zzzz', 'Dockerfile', 'LICENSE'];
  try {
    for (const mode of ['nerd', 'emoji']) {
      setIconMode(mode);
      for (const color of [true, false]) {
        const frame = listFrame(names, color);
        const columns = nameColumns(frame, names);
        assert.equal(new Set(columns).size, 1, `${mode} ${color}`);
        const widths = frame.rows.map((line) => visibleWidth(line));
        assert.equal(new Set(widths).size, 1, `${mode} ${color} widths`);
      }
    }
  } finally {
    setIconMode('nerd');
  }
});

test('the nerd icon column matches the emoji one', () => {
  const names = ['a.js', 'bb.py', 'cc.md'];
  const nerd = nameColumns(listFrame(names, true), names);
  try {
    setIconMode('emoji');
    assert.deepEqual(nameColumns(listFrame(names, true), names), nerd);
  } finally {
    setIconMode('nerd');
  }
});

test('colored rows paint the icon color, no-color rows no escapes', () => {
  const colored = listFrame(['a.py'], true);
  const row = colored.rows.find((line) => stripAnsi(line).includes('a.py'));
  const [red, green, blue] = [0xff, 0xbc, 0x03];
  assert.ok(row.includes(fg([red, green, blue])));
  assert.ok(row.includes(stripAnsi(fileIcon('a.py'))));
  const plain = listFrame(['a.py'], false);
  const text = plain.rows.find((line) => line.includes('a.py'));
  assert.equal(text, stripAnsi(text));
  assert.ok(text.includes(fileIcon('a.py')));
});

test('the dashboard files tile shows nerd icons in their colors', () => {
  const model = {
    files: {
      ready: true,
      total: { files: 4, bytes: 80, lines: 12 },
      dirs: [{ key: 'lib', files: 2, bytes: 40, lines: 8 }],
      exts: [{ key: '.py', files: 4, bytes: 80, lines: 12 }],
      hot: { dirs: new Set(), exts: new Set() },
      delta: null,
    },
  };
  const tile = { key: 'f', title: 'files' };
  const block = filesBlock(model, 36, 8, { now: 1 }, tile);
  const text = (line) => line.map((part) => part.text).join('');
  const folder = text(block.lines[0]);
  const ext = text(block.lines[1]);
  assert.equal(visibleWidth(folder), 36);
  assert.equal(visibleWidth(ext), 36);
  assert.ok(folder.startsWith(folderIcon()));
  assert.ok(ext.startsWith(fileIcon('a.py')));
  assert.equal(folder.indexOf('lib'), ext.indexOf('*.py'));
  const piece = block.lines[1][0];
  assert.deepEqual(piece.fg, markFg(fileMark('a.py')));
  assert.equal(piece.bg, null);
});
