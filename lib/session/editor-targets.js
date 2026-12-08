'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { isTasksEntry, itemPath } = require('../common/files.js');
const { addBlockRange } = require('../diff/diff.js');
const { canEditCode } = require('./items.js');
const unit = require('./unit.js');

// What the editor opens and where: a file, or one diff block. The functions
// here read the session and build the files; they never start a program.

const TEMP_PREFIX = 'reslop-';

const NOT_TEXT = new Set(['note', 'noteSep']);

// The line of the new file where a block starts; 1 when the hunk has none
const blockStart = (item) => {
  const range = addBlockRange(item.hunk, item.blockId);
  return Math.max(1, range.start);
};

const isTextLine = (line) => !NOT_TEXT.has(line.type) && !line.synthetic;

const joinLines = (lines) => (lines.length ? `${lines.join('\n')}\n` : '');

// The two sides of a hunk: its context with the lines taken out, and with the
// lines put in
const hunkSides = (item) => {
  const before = [];
  const after = [];
  for (const line of item.hunk.lines.filter(isTextLine)) {
    if (line.type !== 'add') before.push(line.text);
    if (line.type !== 'del') after.push(line.text);
  }
  return { oldText: joinLines(before), newText: joinLines(after) };
};

// The line of the file view the cursor is on, as a line of the file: the
// lines taken out do not count
const unitFileLine = (ui) => {
  const rows = unit.linesFor(ui, ui.nav.reviewPath);
  const at = Math.min(ui.nav.unitLine, rows.length);
  let line = 0;
  for (let i = 0; i < at; i++) {
    if (rows[i].type !== 'del') line += 1;
  }
  return line + 1;
};

// A file picked on the files screen opens where its first change is
const entryLine = (ui, entry) => {
  const items = ui.items ?? [];
  const item = items[entry.openIndex] ?? items[entry.firstIndex];
  return item && item.hunk ? blockStart(item) : 1;
};

const filesTarget = (ui) => {
  const entry = ui.fileList()[ui.nav.fileCursor];
  if (!entry || isTasksEntry(entry) || !entry.path) return null;
  return { kind: 'file', rel: entry.path, line: entryLine(ui, entry) };
};

const unitTarget = (ui) => {
  const rel = ui.nav.reviewPath;
  if (!rel) return null;
  return { kind: 'file', rel, line: unitFileLine(ui) };
};

const diffTarget = (ui) => {
  const item = ui.current();
  return canEditCode(item) ? { kind: 'block', item } : null;
};

const TARGETS = { files: filesTarget, unit: unitTarget };

// What `e` means on the screen that is shown, or null when it means nothing
const targetOf = (ui) => (TARGETS[ui.nav.pane] ?? diffTarget)(ui);

// A folder of its own, with files that keep their real name and extension, so
// that the editor can colour them. `files` maps a path inside the folder to
// the text. Remove it with `remove`, also after a failure.
const makeTemp = (files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), TEMP_PREFIX));
  const remove = () => {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  };
  try {
    const paths = {};
    for (const [rel, text] of Object.entries(files)) {
      const full = path.join(dir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, text);
      paths[rel] = full;
    }
    return { dir, paths, remove };
  } catch (error) {
    remove();
    throw error;
  }
};

// The two sides of a block, written to a temporary folder for `nvim -d`
const blockSides = (item) => {
  const name = path.basename(itemPath(item));
  const { oldText, newText } = hunkSides(item);
  const oldRel = `old/${name}`;
  const newRel = `new/${name}`;
  const temp = makeTemp({ [oldRel]: oldText, [newRel]: newText });
  const oldFile = temp.paths[oldRel];
  const newFile = temp.paths[newRel];
  return { oldFile, newFile, remove: temp.remove };
};

module.exports = {
  blockStart,
  hunkSides,
  unitFileLine,
  targetOf,
  makeTemp,
  blockSides,
};
