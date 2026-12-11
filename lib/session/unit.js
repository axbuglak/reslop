'use strict';

const files = require('../common/files.js');
const { listPath, isTasksEntry, isTaskItem, isFileView, itemPath } = files;
const { clamp } = require('../common/utilities.js');
const diff = require('../diff/diff.js');
const { unitLines, itemsForPath } = diff;
const { blockLineRange, lineHunks, hunkAround, hunkStep } = diff;
const { fileOffset, mergeEditRows, fileLineIndex } = diff;
const { symbolLine } = require('../review/location.js');
const { renderFrame } = require('../render/frame.js');

const BODY_SHIFT = 1;

const CONTEXT = 1;

const fileText = (ui, rel) => ui.reads.textOf(rel);

const pathItems = (ui, rel) => itemsForPath(ui.items ?? [], rel);

const linesFor = (ui, rel, overlay, base) => {
  const live = ui.composer.liveFileText();
  const shown = overlay === undefined ? live : overlay;
  const seed = base === undefined ? null : base;
  const text = shown === null ? fileText(ui, rel) : shown;
  const group = pathItems(ui, rel);
  if (shown !== null && seed && seed.length) {
    return mergeEditRows(seed, text);
  }
  return unitLines(text, group);
};

const clampUnitLine = (nav, length) => {
  if (!length) {
    nav.unitLine = 0;
    return;
  }
  if (nav.unitLine < 0) nav.unitLine = 0;
  if (nav.unitLine >= length) nav.unitLine = length - 1;
};

const frameBodyH = (frame, ui) => {
  if (frame && frame.bodyH) return frame.bodyH;
  const size = ui?.lastSize ?? ui?.getSize?.();
  const height = size && size.height ? size.height : 24;
  return Math.max(1, height - 4);
};

// The body row each line starts at when the last frame painted these lines
// (a wrapped or side-by-side line is not one row), else null
const frameRows = (frame, length) => {
  const rows = frame?.lineRows;
  return rows && rows.length === length + 1 ? rows : null;
};

const lineSpan = (rows, first, last) => {
  if (!rows) return { first, last };
  return {
    first: rows[first],
    last: Math.max(rows[first], rows[last + 1] - 1),
  };
};

// The last line that starts on the row or above it
const lineAt = (rows, row, length) => {
  if (!rows) return clamp(row, 0, length - 1);
  let at = 0;
  for (let i = 0; i < length && rows[i] <= row; i++) at = i;
  return at;
};

const ensureRangeVisible = (nav, firstLine, lastLine, frame, ui, length) => {
  const bodyH = frameBodyH(frame, ui);
  const rows = frameRows(frame, length);
  const span = lineSpan(rows, firstLine, lastLine);
  const diffFirst = span.first + BODY_SHIFT;
  const diffLast = span.last + BODY_SHIFT;
  const diffSpan = diffLast - diffFirst + 1;
  let first = diffFirst;
  let last = diffLast;
  if (diffSpan <= bodyH) {
    const padFirst = Math.max(0, span.first - CONTEXT) + BODY_SHIFT;
    const padLast = span.last + CONTEXT + BODY_SHIFT;
    if (padLast - padFirst + 1 <= bodyH) {
      first = padFirst;
      last = padLast;
    }
  }
  const rowsShown = last - first + 1;
  let scroll = nav.scroll ?? 0;
  if (rowsShown > bodyH) {
    scroll = first;
  } else {
    if (first < scroll) scroll = first;
    const viewLast = scroll + bodyH - 1;
    if (last > viewLast) scroll = last - bodyH + 1;
  }
  const max = rows ? frame.scrollMax : Infinity;
  nav.scroll = clamp(scroll, 0, Math.max(0, max));
};

const ensureVisible = (nav, length, frame, ui) => {
  clampUnitLine(nav, length);
  const line = nav.unitLine;
  ensureRangeVisible(nav, line, line, frame, ui, length);
};

const followFileCursor = (nav, editor, frame, rows) => {
  if (!editor) return;
  const fileLine = editor.linePos().line;
  if (rows && rows.length) {
    nav.unitLine = fileLineIndex(rows, fileLine);
    return void ensureVisible(nav, rows.length, frame);
  }
  const length = `${editor.text}`.split('\n').length;
  nav.unitLine = fileLine;
  ensureVisible(nav, length, frame);
};

const jumpToItem = (ui, item) => {
  const nav = ui.nav;
  const rel = nav.reviewPath;
  const lines = linesFor(ui, rel);
  const items = ui.items ?? [];
  const index = items.indexOf(item);
  if (index >= 0) nav.index = index;
  const range = blockLineRange(lines, item);
  nav.unitLine = range.start;
  const { start, end } = range;
  ensureRangeVisible(nav, start, end, ui.lastFrame, ui, lines.length);
};

// The diff and the file view show the whole file, a change that is not text
// or a task has no file to show
const showsFile = (ui) => {
  const { pane } = ui.nav;
  if (pane === 'unit') return true;
  const item = pane === 'diff' ? ui.current() : null;
  return Boolean(item) && !isTaskItem(item) && !item.file?.isBinary;
};

// The hunk nearest the cursor is the current one: the actions act on it
const syncHunk = (ui, rows) => {
  const hunks = lineHunks(rows);
  const near = hunks[hunkAround(hunks, ui.nav.unitLine)];
  const index = near ? (ui.items ?? []).indexOf(near.item) : -1;
  if (index >= 0) ui.nav.index = index;
};

// The cursor stays in sight when the rows change under it: the rows painted
// last were of the layout before, so the frame is made again
const revealCursor = (ui) => {
  const { nav } = ui;
  const rows = linesFor(ui, nav.reviewPath);
  const { width, height } = ui.getSize();
  const frame = renderFrame(ui.view(), { width, height, color: false });
  ensureVisible(nav, rows.length, frame, ui);
};

const settleCursor = (ui, rows) => {
  syncHunk(ui, rows);
  ui.status = '';
  ui.nav.clearSelection();
};

const moveCursor = (ui, delta) => {
  const { nav } = ui;
  const rows = linesFor(ui, nav.reviewPath);
  if (!rows.length) return;
  nav.unitLine = clamp(nav.unitLine + delta, 0, rows.length - 1);
  ensureVisible(nav, rows.length, ui.lastFrame, ui);
  settleCursor(ui, rows);
};

// A cursor that scrolled out of the window is pulled to its edge
const keepInView = (ui, rows) => {
  const { nav } = ui;
  const length = rows.length;
  const frame = ui.lastFrame;
  const map = frameRows(frame, length);
  const scroll = nav.scroll ?? 0;
  const top = Math.max(0, scroll - BODY_SHIFT);
  const bottom = Math.max(top, scroll + frameBodyH(frame, ui) - BODY_SHIFT - 1);
  const row = map ? map[nav.unitLine] : nav.unitLine;
  if (row > bottom) {
    nav.unitLine = lineAt(map, bottom, length);
  } else if (row < top) {
    const line = lineAt(map, top, length);
    const above = map && map[line] < top;
    nav.unitLine = above ? Math.min(line + 1, length - 1) : line;
  }
};

const scrollView = (ui, delta) => {
  const { nav } = ui;
  const max = ui.lastFrame?.scrollMax ?? Infinity;
  nav.scroll = clamp(Math.min(nav.scroll, max) + delta, 0, max);
  const rows = linesFor(ui, nav.reviewPath);
  keepInView(ui, rows);
  settleCursor(ui, rows);
};

const jumpView = (ui, toEnd) => {
  const { nav } = ui;
  const rows = linesFor(ui, nav.reviewPath);
  nav.unitLine = toEnd ? Math.max(0, rows.length - 1) : 0;
  if (toEnd) ensureVisible(nav, rows.length, ui.lastFrame, ui);
  else nav.scroll = 0;
  settleCursor(ui, rows);
};

// The line a click lands on, its row is counted from the terminal's second
const clickLine = (ui, cell) => {
  const { nav } = ui;
  const frame = ui.lastFrame;
  const at = cell.y - 2;
  if (!showsFile(ui) || !frame || !nav.reviewPath) return;
  if (at < 0 || at >= frame.bodyH) return;
  const rows = linesFor(ui, nav.reviewPath);
  const row = frame.scroll + at - BODY_SHIFT;
  if (!rows.length || row < 0) return;
  nav.unitLine = lineAt(frameRows(frame, rows.length), row, rows.length);
  syncHunk(ui, rows);
};

// A step to the previous or next hunk of the file, none past the first or
// the last
const moveUnitBlock = (ui, step) => {
  const nav = ui.nav;
  if (!nav.reviewPath) return;
  nav.clearSelection();
  const hunks = lineHunks(linesFor(ui, nav.reviewPath));
  if (!hunks.length) {
    ui.status = 'not a diff block';
    return;
  }
  const at = hunkStep(hunks, nav.unitLine, step);
  if (at < 0) {
    ui.status = step < 0 ? 'first hunk' : 'last hunk';
    return;
  }
  jumpToItem(ui, hunks[at].item);
  ui.status = '';
};

const showFile = async (ui, entry, pane = 'unit') => {
  await ui.reads.loadText(entry.path);
  const nav = ui.nav;
  nav.backToTasks = false;
  nav.reviewPath = entry.path;
  nav.tasksOpen = false;
  nav.pane = pane;
  nav.scroll = 0;
  nav.unitLine = 0;
  nav.clearSelection();
  const items = ui.items ?? [];
  const group = pathItems(ui, entry.path);
  if (group.length) {
    const want = items[entry.openIndex] ?? items[entry.firstIndex] ?? group[0];
    const item = group.includes(want) ? want : group[0];
    jumpToItem(ui, item);
  } else {
    nav.unitLine = 0;
  }
  ui.status = '';
};

// A location from a task: the file at a line or a symbol, the top when the
// symbol is not there; Escape goes back to the task
const showLocation = async (ui, found) => {
  await showFile(ui, { path: found.rel });
  const nav = ui.nav;
  nav.backToTasks = true;
  const text = fileText(ui, found.rel);
  let line = found.line ? found.line - 1 : 0;
  if (found.symbol && !found.line) {
    const at = symbolLine(text, found.symbol);
    if (at < 0) ui.status = `not found: ${found.symbol}`;
    line = Math.max(0, at);
  }
  const rows = linesFor(ui, found.rel);
  nav.unitLine = fileLineIndex(rows, line);
  ensureVisible(nav, rows.length, ui.lastFrame);
};

const openUnitFile = (ui, entry) => {
  if (!entry || isTasksEntry(entry)) return;
  ui.ops.hold(showFile(ui, entry));
};

// The previous or next file of the list; the first and the last stop
const moveFile = (ui, step, quiet = false) => {
  const { nav } = ui;
  const list = ui.fileList().filter((entry) => !isTasksEntry(entry));
  const at = list.findIndex((entry) => entry.path === nav.reviewPath);
  const entry = at + step < 0 ? null : list[at + step];
  if (!entry) {
    if (!quiet) ui.status = step < 0 ? 'first file' : 'last file';
    return;
  }
  ui.ops.hold(showFile(ui, entry, nav.pane));
};

// After a change is staged the cursor goes on to the next hunk, else to
// the next file of the diff
const advanceHunk = (ui) => {
  const { nav } = ui;
  const hunks = lineHunks(linesFor(ui, nav.reviewPath));
  const at = hunkStep(hunks, nav.unitLine, 1);
  if (at >= 0) return void jumpToItem(ui, hunks[at].item);
  if (nav.pane === 'diff') moveFile(ui, 1, true);
};

// The cursor goes to the change, loading its file when it is not at hand
const focusItem = (ui, item) => {
  if (!item || isTaskItem(item)) return;
  const { nav } = ui;
  const rel = listPath(item);
  if (nav.reviewPath !== rel) nav.scroll = 0;
  nav.reviewPath = rel;
  const index = (ui.items ?? []).indexOf(item);
  if (index >= 0) nav.index = index;
  if (ui.reads.cached(rel) !== null) return void jumpToItem(ui, item);
  ui.ops.hold(ui.reads.loadText(rel).then(() => jumpToItem(ui, item)));
};

// After a reload the cursor stays in its file; when the list moved on to
// another file it goes to the change it stopped on, and when the change the
// reload kept is not the one at the cursor, the cursor goes to it
const settleView = (ui, was) => {
  const { nav } = ui;
  if (!isFileView(nav.pane) || !nav.reviewPath) return;
  if (nav.reviewPath !== was) return void focusItem(ui, ui.current());
  const rows = linesFor(ui, nav.reviewPath);
  clampUnitLine(nav, rows.length);
  const hunks = lineHunks(rows);
  const kept = hunks.findIndex((hunk) => hunk.item === ui.current());
  if (kept >= 0 && hunkAround(hunks, nav.unitLine) !== kept) {
    return void jumpToItem(ui, hunks[kept].item);
  }
  syncHunk(ui, rows);
};

const editCursor = (ui) => {
  const { nav } = ui;
  const rel = nav.reviewPath ?? itemPath(ui.current());
  const text = fileText(ui, rel);
  const rows = unitLines(text, pathItems(ui, rel));
  const at = clamp(nav.unitLine ?? 0, 0, Math.max(0, rows.length - 1));
  return { text, cursor: fileOffset(rows, at), rows };
};

module.exports = {
  fileText,
  linesFor,
  followFileCursor,
  jumpToItem,
  showsFile,
  revealCursor,
  moveCursor,
  scrollView,
  jumpView,
  clickLine,
  moveUnitBlock,
  moveFile,
  advanceHunk,
  focusItem,
  settleView,
  showFile,
  showLocation,
  openUnitFile,
  editCursor,
};
