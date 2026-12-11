'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { isTasksEntry, itemPath, isFileView } = require('../common/files.js');
const { addBlockRange } = require('../diff/diff.js');
const { canEditCode } = require('./items.js');
const unit = require('./unit.js');

// What the editor opens and where: a file, or one diff block. The functions
// here read the session and build the files; they never start a program.

const TEMP_PREFIX = 'reslop-';

const NOT_TEXT = new Set(['note', 'noteSep']);

// The line of the new file where a block starts; 1 when the hunk has none.
// A block that only takes lines out starts at the line that follows them.
const blockStart = (item) => {
  const range = addBlockRange(item.hunk, item.blockId);
  return Math.max(1, range.start);
};

const isTextLine = (line) => !NOT_TEXT.has(line.type) && !line.synthetic;

// The same line inside the new side that `hunkSides` writes to a temporary
// file, which holds the hunk alone: it counts from 1 and stops at the last
// line, where a block that ends the file leaves the editor
const blockStartIn = (item) => {
  const texts = item.hunk.lines.filter(isTextLine);
  const total = texts.filter((line) => line.type !== 'del').length;
  let at = 1;
  for (const line of texts) {
    if (line.blockId === item.blockId && line.type !== 'ctx') break;
    if (line.type !== 'del') at += 1;
  }
  return Math.min(at, Math.max(1, total));
};

// Whether the file on disk shows the new side of the block as it is. A
// staged block has the index as its new side, and a deleted file is not there.
const inWorktree = (item) => item.origin !== 'staged' && !item.file.isDeleted;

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
  const rel = ui.nav.reviewPath ?? itemPath(ui.current());
  const rows = unit.linesFor(ui, rel);
  if (!rows || !rows.length) return 1;
  const at = Math.max(0, Math.min(ui.nav.unitLine ?? 0, rows.length - 1));
  const rowNo = (row) => row?.newNo;
  if (rowNo(rows[at])) return rowNo(rows[at]);
  for (let i = at + 1; i < rows.length; i++) {
    if (rowNo(rows[i])) return rowNo(rows[i]);
  }
  for (let i = at - 1; i >= 0; i--) {
    if (rowNo(rows[i])) return rowNo(rows[i]);
  }
  let line = 0;
  for (let i = 0; i <= at && i < rows.length; i++) {
    if (rows[i].type !== 'del') line += 1;
  }
  return Math.max(1, line);
};

// A file picked on the files screen opens where its first change is
const entryItem = (ui, entry) => {
  const items = ui.items ?? [];
  return items[entry.openIndex] ?? items[entry.firstIndex];
};

const entryLine = (ui, entry) => {
  const item = entryItem(ui, entry);
  return item && item.hunk ? blockStart(item) : 1;
};

// A file that is deleted has nothing to open, only its removed lines to read
const deletedBlock = (ui, rel) => {
  const items = ui.items ?? [];
  const found = items.find(
    (item) => itemPath(item) === rel && item.file.isDeleted,
  );
  return found && canEditCode(found) ? { kind: 'block', item: found } : null;
};

const filesTarget = (ui) => {
  const entry = ui.fileList()[ui.nav.fileCursor];
  if (!entry || isTasksEntry(entry) || !entry.path) return null;
  const deleted = deletedBlock(ui, entry.path);
  if (deleted) return deleted;
  return { kind: 'file', rel: entry.path, line: entryLine(ui, entry) };
};

const unitTarget = (ui) => {
  const rel = ui.nav.reviewPath ?? itemPath(ui.current());
  if (!rel) {
    const item = ui.current();
    return canEditCode(item) ? { kind: 'block', item } : null;
  }
  return deletedBlock(ui, rel) ?? { kind: 'file', rel, line: unitFileLine(ui) };
};

const diffTarget = (ui) => {
  if (isFileView(ui.nav.pane)) return unitTarget(ui);
  const item = ui.current();
  return canEditCode(item) ? { kind: 'block', item } : null;
};

const TARGETS = { files: filesTarget, unit: unitTarget, diff: unitTarget };

// What `e` means on the screen that is shown, or null when it means nothing
const targetOf = (ui) => {
  if (isFileView(ui.nav.pane)) return unitTarget(ui);
  return (TARGETS[ui.nav.pane] ?? diffTarget)(ui);
};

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
      fs.writeFileSync(full, text ?? '');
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
  blockStartIn,
  inWorktree,
  hunkSides,
  unitFileLine,
  targetOf,
  makeTemp,
  blockSides,
};
