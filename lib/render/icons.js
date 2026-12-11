'use strict';

const { baseName } = require('../common/paths.js');
const ansi = require('../term/ansi.js');
const { visibleWidth, paint, THEME } = ansi;
const {
  BY_EXT,
  BY_NAME,
  FOLDER: NF_FOLDER,
  FILE_DEFAULT,
} = require('./icon-table.js');

const ICON_W = 2;
const ICON_GAP = ' ';
const NO_EXT = '(none)';

// Current icon mode; set by setIconMode() called from lifecycle.applyPrefs()
let iconMode = 'nerd';

const setIconMode = (mode) => {
  iconMode = mode === 'emoji' ? 'emoji' : 'nerd';
};

const getIconMode = () => iconMode;

// ── Emoji icon tables (unchanged) ───────────────────────────────────────────

const RAW = {
  folder: '📁',
  file: '📄',
  bare: '📃',
  tasks: '📋',
  license: '⚖️',
  env: '🔐',
  git: '🙈',
  dot: '⚫',
};

const RAW_EMOJI = {
  html: '🌐',
  htm: '🌐',
  css: '🎨',
  csv: '📊',
  tsv: '📊',
  yml: '⚙️',
  yaml: '⚙️',
  ini: '⚙️',
  md: '⬇️',
  mdx: '⬇️',
  txt: '📄',
  rst: '📄',
  sh: '🐚',
  bash: '🐚',
  zsh: '🐚',
  py: '🐍',
  rb: '💎',
  rs: '🦀',
  java: '☕',
  php: '🐘',
  swift: '🟠',
  dart: '🎯',
  c: '🔷',
  h: '🔷',
  cc: '🔷',
  cpp: '🔷',
  sql: '🗃️',
  wasm: '🧊',
  bin: '📦',
  svg: '✒️',
  png: '🌄',
  jpg: '🌄',
  jpeg: '🌄',
  gif: '🌄',
  webp: '🌄',
  ico: '🌄',
  mp3: '🎵',
  wav: '🎵',
  ogg: '🎵',
  mp4: '🎬',
  webm: '🎬',
  mov: '🎬',
  zip: '📦',
  tar: '📦',
  gz: '📦',
  tgz: '📦',
  rar: '📦',
  '7z': '📦',
  env: '🔐',
  pem: '🔑',
  key: '🔑',
  cert: '🔐',
  crt: '🔐',
  lock: '🔒',
};

const RAW_NAME = {
  '.gitignore': '🙈',
  '.gitattributes': '🙈',
  '.gitmodules': '🙈',
  '.env': '🔐',
  Dockerfile: '🐳',
  Makefile: '🔨',
  'package.json': '📦',
  'package-lock.json': '📦',
};

const BADGES = {
  js: { text: 'js', tone: 'yellow' },
  mjs: { text: 'js', tone: 'yellow' },
  cjs: { text: 'js', tone: 'yellow' },
  jsx: { text: 'js', tone: 'yellow' },
  ts: { text: 'ts', tone: 'blue' },
  mts: { text: 'ts', tone: 'blue' },
  cts: { text: 'ts', tone: 'blue' },
  tsx: { text: 'ts', tone: 'blue' },
  json: { text: '{}', tone: 'orange' },
  jsonc: { text: '{}', tone: 'orange' },
  xml: { text: '<>', tone: 'orange' },
  cs: { text: 'c#', tone: 'purple' },
  kt: { text: 'kt', tone: 'magenta' },
  kts: { text: 'kt', tone: 'magenta' },
  go: { text: 'go', tone: 'cyan' },
};

const BADGE_FG = [10, 12, 15];

const BADGE_BG = {
  yellow: [221, 190, 82],
  blue: [88, 166, 255],
  orange: [220, 150, 82],
  purple: [191, 140, 220],
  magenta: [201, 120, 180],
  cyan: [86, 196, 214],
};

const LICENSE_NAMES = [
  'license',
  'licence',
  'copying',
  'unlicense',
  'copyright',
];

const DOT_PREFIX = [
  { prefix: '.env', icon: 'env' },
  { prefix: '.git', icon: 'git' },
];

// ── Width helpers ────────────────────────────────────────────────────────────

// A one-column glyph grows by a space. A wide glyph such as 📁 stays two.
// Nerd Font PUA glyphs are 1 col per graphemeWidth, so they also get padded.
const fitIcon = (icon) => {
  const trimmed = icon.replace(/ +$/u, '');
  if (visibleWidth(trimmed) >= ICON_W) return trimmed;
  return `${trimmed} `;
};

const fitMap = (map) => {
  const out = {};
  for (const key of Object.keys(map)) out[key] = fitIcon(map[key]);
  return out;
};

// ── Emoji icon objects ───────────────────────────────────────────────────────

const EMOJI = fitMap(RAW);
const FILE_EMOJI = fitMap(RAW_EMOJI);
const NAME_EMOJI = fitMap(RAW_NAME);
const FOLDER = EMOJI.folder;

// ── Nerd Font colour helpers ─────────────────────────────────────────────────

const hexToRgb = (hex) => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

const rgbCache = new Map();
const toRgb = (hex) => {
  let rgb = rgbCache.get(hex);
  if (!rgb) {
    rgb = hexToRgb(hex);
    rgbCache.set(hex, rgb);
  }
  return rgb;
};

// devicons colours are made for dark editors; dark ones vanish on the black
// theme and light ones on the light theme, so lift or drop them to a minimum
// contrast against the background they sit on
const MIN_CONTRAST = 3;

const channelLight = (value) => {
  const unit = value / 255;
  if (unit <= 0.03928) return unit / 12.92;
  return ((unit + 0.055) / 1.055) ** 2.4;
};

const lightOf = ([red, green, blue]) =>
  0.2126 * channelLight(red) +
  0.7152 * channelLight(green) +
  0.0722 * channelLight(blue);

const contrastOf = (one, two) => {
  const high = Math.max(lightOf(one), lightOf(two));
  const low = Math.min(lightOf(one), lightOf(two));
  return (high + 0.05) / (low + 0.05);
};

const legible = (rgb, ground) => {
  if (contrastOf(rgb, ground) >= MIN_CONTRAST) return rgb;
  const pole = lightOf(ground) > 0.4 ? [0, 0, 0] : [255, 255, 255];
  for (let part = 0.1; part < 1; part += 0.1) {
    const mixed = rgb.map((v, i) => Math.round(v + (pole[i] - v) * part));
    if (contrastOf(mixed, ground) >= MIN_CONTRAST) return mixed;
  }
  return pole;
};

// The colour a nerd mark is painted in on `ground` (default: theme page)
const markFg = (mark, ground = THEME.ctxBg) => legible(mark.nerdColor, ground);

// ── Emoji path ───────────────────────────────────────────────────────────────

const extOf = (name) => {
  const at = name.lastIndexOf('.');
  if (at <= 0) return '';
  return name.slice(at + 1).toLowerCase();
};

const isLicenseName = (name) => {
  const lower = name.toLowerCase();
  if (LICENSE_NAMES.includes(lower)) return true;
  const stem = lower.split('.')[0];
  return LICENSE_NAMES.includes(stem);
};

const dotIcon = (name) => {
  const hit = DOT_PREFIX.find((row) => name.startsWith(row.prefix));
  if (hit) return EMOJI[hit.icon];
  return EMOJI.dot;
};

const plainMark = (text) => ({ text, tone: '' });

const fileMarkEmoji = (rel) => {
  const name = baseName(`${rel ?? ''}`);
  if (isLicenseName(name)) return plainMark(EMOJI.license);
  const named = NAME_EMOJI[name];
  if (named) return plainMark(named);
  if (name.startsWith('.')) return plainMark(dotIcon(name));
  const ext = extOf(name);
  const badge = BADGES[ext];
  if (badge) return { text: badge.text, tone: badge.tone };
  const icon = FILE_EMOJI[ext];
  if (icon) return plainMark(icon);
  if (!ext) return plainMark(EMOJI.bare);
  return plainMark(EMOJI.file);
};

// ── Nerd Font path ───────────────────────────────────────────────────────────

// A nerd mark may carry a nerd icon color (nerdColor, an rgb array) instead of
// a badge tone, so the paint path applies it; tone stays '' for nerd icons.
const nerdMark = (entry) => {
  const { icon, color } = entry;
  return { text: fitIcon(icon), tone: '', nerdColor: toRgb(color) };
};

const fileMarkNerd = (rel) => {
  const name = baseName(`${rel ?? ''}`);
  const lower = name.toLowerCase();

  // Exact filename lookup (case-insensitive like nvim-web-devicons)
  const byName = BY_NAME[name] || BY_NAME[lower];
  if (byName) return nerdMark(byName);

  // License names
  if (isLicenseName(name)) {
    return nerdMark({ icon: '\u{E60A}', color: '#D0BF41' });
  }

  // Dot-files: check BY_NAME first (already done above), then git/env prefixes
  if (name.startsWith('.')) {
    if (name.startsWith('.git')) {
      return nerdMark({ icon: '\u{E702}', color: '#F54D27' });
    }
    if (name.startsWith('.env')) {
      return nerdMark({ icon: '\u{F462}', color: '#FAF743' });
    }
    // Generic dotfile
    return nerdMark({ icon: '\u{E615}', color: '#6D8086' });
  }

  const ext = extOf(name);
  if (ext) {
    const byExt = BY_EXT[ext];
    if (byExt) return nerdMark(byExt);
  } else {
    // No extension: bare file
    return nerdMark(FILE_DEFAULT);
  }

  return nerdMark(FILE_DEFAULT);
};

// ── Public API ───────────────────────────────────────────────────────────────

const fileMark = (rel) =>
  iconMode === 'nerd' ? fileMarkNerd(rel) : fileMarkEmoji(rel);

const extMark = (key) => {
  if (!key || key === NO_EXT) {
    if (iconMode === 'nerd') return nerdMark(FILE_DEFAULT);
    return plainMark(EMOJI.bare);
  }
  const ext = key.startsWith('.') ? key.slice(1) : key;
  return fileMark(`file.${ext.toLowerCase()}`);
};

const entryMark = (entry) => {
  if (entry && entry.kind === 'tasks') {
    if (iconMode === 'emoji') return plainMark(EMOJI.tasks);
    return nerdMark({ icon: '\u{F0756}', color: '#89CFF0' });
  }
  return fileMark(entry && entry.path);
};

const entryIcon = (entry) => entryMark(entry).text;

const badgeColors = (tone) => {
  const bg = BADGE_BG[tone];
  if (!bg) return null;
  return { fg: BADGE_FG, bg };
};

const folderMark = () => {
  if (iconMode === 'nerd') return nerdMark(NF_FOLDER);
  return plainMark(FOLDER);
};

const paintIconLead = (mark, rowFg, rowBg, color, bold) => {
  const chip = badgeColors(mark.tone);
  let iconFg = rowFg;
  let iconBg = rowBg;
  let iconBold = bold;
  if (chip) {
    iconFg = chip.fg;
    iconBg = chip.bg;
    iconBold = true;
  } else if (mark.nerdColor) {
    iconFg = markFg(mark, rowBg);
  }
  const icon = paint(mark.text, iconFg, iconBg, color, iconBold);
  const gap = paint(ICON_GAP, rowFg, rowBg, color, bold);
  return icon + gap;
};

// folderIcon() returns the current 2-col folder glyph string.
// Callers that need a string (template literals, row labels) should call this
// instead of importing FOLDER directly, so mode switch takes effect.
const folderIcon = () =>
  iconMode === 'nerd' ? fitIcon(NF_FOLDER.icon) : FOLDER;

module.exports = {
  ICON_GAP,
  setIconMode,
  getIconMode,
  fileMark,
  extMark,
  entryMark,
  entryIcon,
  badgeColors,
  markFg,
  folderMark,
  folderIcon,
  paintIconLead,
};
