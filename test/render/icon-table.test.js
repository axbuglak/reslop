'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const ansi = require('../../lib/term/ansi.js');
const { visibleWidth, stripAnsi, THEME, setTheme } = ansi;
const icons = require('../../lib/render/icons.js');
const { fileMark, extMark, entryMark, folderMark, folderIcon } = icons;
const { setIconMode, getIconMode, markFg } = icons;
const table = require('../../lib/render/icon-table.js');
const { BY_EXT, BY_NAME, FOLDER, FILE_DEFAULT } = table;

const PUA = /^[\uE000-\uF8FF\u{F0000}-\u{FFFFD}]$/u;
const HEX = /^#[0-9A-Fa-f]{6}$/;

const ENTRIES = [
  ...Object.entries(BY_EXT).map(([key, value]) => ['ext', key, value]),
  ...Object.entries(BY_NAME).map(([key, value]) => ['name', key, value]),
  ['folder', 'folder', FOLDER],
  ['default', 'default', FILE_DEFAULT],
];

const relOf = (kind, key) => (kind === 'ext' ? `a.${key}` : key);

const markOf = (kind, key) => {
  if (kind === 'folder') return folderMark();
  if (kind === 'default') return fileMark('a.unknownext');
  return fileMark(relOf(kind, key));
};

const emojiCell = (kind, key) => {
  setIconMode('emoji');
  try {
    return markOf(kind, key).text;
  } finally {
    setIconMode('nerd');
  }
};

const contrast = (one, two) => {
  const channel = (value) => {
    const unit = value / 255;
    if (unit <= 0.03928) return unit / 12.92;
    return ((unit + 0.055) / 1.055) ** 2.4;
  };
  const light = ([r, g, b]) =>
    0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  const high = Math.max(light(one), light(two));
  const low = Math.min(light(one), light(two));
  return (high + 0.05) / (low + 0.05);
};

const rgbOf = (hex) =>
  [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

test('the default icon mode is nerd and bad values fall back to it', () => {
  assert.equal(getIconMode(), 'nerd');
  try {
    setIconMode('emoji');
    assert.equal(getIconMode(), 'emoji');
    setIconMode('bogus');
    assert.equal(getIconMode(), 'nerd');
    setIconMode(undefined);
    assert.equal(getIconMode(), 'nerd');
  } finally {
    setIconMode('nerd');
  }
});

test('every table entry is a single private-use glyph with a hex color', () => {
  assert.ok(ENTRIES.length > 140);
  for (const [kind, key, entry] of ENTRIES) {
    assert.match(entry.icon, PUA, `${kind} ${key} icon`);
    assert.match(entry.color, HEX, `${kind} ${key} color`);
  }
});

test('every entry fills the same two-column cell as its emoji', () => {
  for (const [kind, key] of ENTRIES) {
    const mark = markOf(kind, key);
    const plain = emojiCell(kind, key);
    assert.equal(visibleWidth(mark.text), 2, `${kind} ${key} nerd`);
    assert.equal(visibleWidth(plain), 2, `${kind} ${key} emoji`);
    assert.equal(visibleWidth(mark.text), visibleWidth(plain), key);
    assert.equal(stripAnsi(mark.text), mark.text, key);
    assert.equal(mark.tone, '', key);
    assert.equal(mark.nerdColor.length, 3, key);
  }
  assert.equal(visibleWidth(folderIcon()), 2);
  assert.equal(visibleWidth(entryMark({ kind: 'tasks' }).text), 2);
  assert.equal(visibleWidth(entryMark({ path: 'a.js' }).text), 2);
});

test('the fallback glyphs of licence, git, env and dotfiles are real', () => {
  for (const rel of ['LICENSE-MIT', '.gitkeep', '.env.local', '.hidden']) {
    const mark = fileMark(rel);
    assert.match(mark.text.trimEnd(), PUA, rel);
    assert.equal(visibleWidth(mark.text), 2, rel);
  }
  const tasks = entryMark({ kind: 'tasks', path: 'TODOs' });
  assert.match(tasks.text.trimEnd(), PUA);
});

test('a filename beats an extension, which beats the default', () => {
  const named = fileMark('package.json');
  const json = fileMark('data.json');
  assert.equal(named.text, `${BY_NAME['package.json'].icon} `);
  assert.equal(json.text, `${BY_EXT.json.icon} `);
  assert.notEqual(named.text, json.text);
  assert.deepEqual(named.nerdColor, rgbOf(BY_NAME['package.json'].color));
  assert.deepEqual(json.nerdColor, rgbOf(BY_EXT.json.color));
  assert.equal(fileMark('Dockerfile').text, `${BY_NAME.Dockerfile.icon} `);
  assert.equal(
    fileMark('vite.config.ts').text,
    `${BY_NAME['vite.config.ts'].icon} `,
  );
  assert.equal(fileMark('a.ts').text, `${BY_EXT.ts.icon} `);
  const unknown = fileMark('a.zzzz');
  assert.equal(unknown.text, `${FILE_DEFAULT.icon} `);
  assert.deepEqual(unknown.nerdColor, rgbOf(FILE_DEFAULT.color));
  assert.deepEqual(fileMark('notes').nerdColor, rgbOf(FILE_DEFAULT.color));
});

test('lookup ignores the folder and the case of the extension', () => {
  assert.equal(fileMark('src/deep/a.JS').text, fileMark('a.js').text);
  assert.equal(fileMark('src/deep/Makefile').text, fileMark('Makefile').text);
  assert.equal(fileMark('src\\deep\\a.py').text, fileMark('a.py').text);
  assert.equal(fileMark('dir.js/notes').text, fileMark('notes').text);
  assert.equal(fileMark('.gitignore').text, `${BY_NAME['.gitignore'].icon} `);
  assert.equal(fileMark(null).text, fileMark('').text);
  assert.equal(extMark('.js').text, fileMark('a.js').text);
  assert.equal(extMark('js').text, fileMark('a.js').text);
  assert.equal(extMark('(none)').text, `${FILE_DEFAULT.icon} `);
  assert.equal(extMark('').text, `${FILE_DEFAULT.icon} `);
});

test('the folder icon is the table folder in nerd mode', () => {
  assert.equal(folderIcon(), `${FOLDER.icon} `);
  const mark = folderMark();
  assert.equal(mark.text, folderIcon());
  assert.deepEqual(mark.nerdColor, rgbOf(FOLDER.color));
});

test('setIconMode switches every public icon at render time', () => {
  const probe = () => ({
    file: fileMark('a.py').text,
    named: fileMark('Dockerfile').text,
    ext: extMark('.py').text,
    folder: folderIcon(),
    mark: folderMark().text,
    tasks: entryMark({ kind: 'tasks' }).text,
  });
  const nerd = probe();
  try {
    setIconMode('emoji');
    const emoji = probe();
    assert.deepEqual(emoji, {
      file: '🐍',
      named: '🐳',
      ext: '🐍',
      folder: '📁',
      mark: '📁',
      tasks: '📋',
    });
    assert.equal(fileMark('a.py').nerdColor, undefined);
    assert.equal(fileMark('a.js').text, 'js');
    for (const key of Object.keys(nerd)) assert.notEqual(nerd[key], emoji[key]);
    setIconMode('nerd');
    assert.deepEqual(probe(), nerd);
  } finally {
    setIconMode('nerd');
  }
});

test('the table keeps the MIT attribution of nvim-web-devicons', () => {
  const file = path.join(__dirname, '../../lib/render/icon-table.js');
  const head = fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .slice(0, 12)
    .join('\n');
  assert.match(head, /nvim-web-devicons/);
  assert.match(head, /MIT/);
  assert.match(head, /Copyright \(c\) 2023 nvim-tree/);
  assert.match(head, /github\.com\/nvim-tree\/nvim-web-devicons/);
});

test('icon colors stay readable on the black, dark and light pages', () => {
  try {
    for (const name of ['black', 'dark', 'light']) {
      setTheme(name);
      const ground = THEME.ctxBg;
      for (const [kind, key] of ENTRIES) {
        const mark = markOf(kind, key);
        const shown = markFg(mark);
        assert.ok(contrast(shown, ground) >= 3, `${name} ${kind} ${key}`);
      }
      const panels = [
        [13, 13, 13],
        [20, 20, 20],
      ];
      for (const panel of panels) {
        const shown = markFg(fileMark('a.diff'), panel);
        assert.ok(contrast(shown, panel) >= 3, `${name} panel`);
      }
    }
  } finally {
    setTheme('dark');
  }
});

test('a readable color is kept and an unreadable one is moved', () => {
  const black = [0, 0, 0];
  const white = [255, 255, 255];
  const bright = { nerdColor: [0xcb, 0xcb, 0x41] };
  assert.deepEqual(markFg(bright, black), bright.nerdColor);
  const dim = { nerdColor: [0x41, 0x53, 0x5b] };
  const lifted = markFg(dim, black);
  assert.ok(lifted[0] > dim.nerdColor[0]);
  assert.ok(contrast(lifted, black) >= 3);
  const pale = { nerdColor: [0xed, 0xed, 0xed] };
  const dropped = markFg(pale, white);
  assert.ok(dropped[0] < pale.nerdColor[0]);
  assert.ok(contrast(dropped, white) >= 3);
});
