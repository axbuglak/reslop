'use strict';

const files = require('../common/files.js');
const { listPath, isTaskItem, isTasksEntry, isReadOnlyOrigin } = files;
const { needsReload } = require('./items.js');
const { successorOf, landOn } = require('./step.js');
const filesPane = require('./files-pane.js');
const { selectNextFileAfter } = require('./change-actions.js');

// The file under the cursor of the pane: its list entry, the file the unit
// view shows, or the file of the block
const targetRel = (ui) => {
  const { pane, reviewPath } = ui.nav;
  if (pane === 'unit') return reviewPath || '';
  if (pane === 'files') {
    const entry = ui.fileCursorEntry();
    if (!entry || isTasksEntry(entry) || entry.kind === 'folder') return '';
    return entry.path;
  }
  const item = ui.current();
  return item && !isTaskItem(item) ? listPath(item) : '';
};

const itemsOf = (ui, rel) =>
  ui.items.filter((item) => !isTaskItem(item) && listPath(item) === rel);

// Why a file cannot be discarded, or '' when it can
const refusal = (ui, rel) => {
  const writes = ui.capabilities.changes;
  if (!writes || typeof ui.repo.discardFile !== 'function') return 'read only';
  const items = rel ? itemsOf(ui, rel) : [];
  if (!items.length) return 'no changes';
  if (items.some((item) => isReadOnlyOrigin(item.origin))) return 'read only';
  return '';
};

// The unit view of a file that is gone goes back to the list of files
const settleUnit = (ui, rel) => {
  if (ui.fileList().some((entry) => entry.path === rel)) return;
  filesPane.showFiles(ui);
  selectNextFileAfter(ui, rel);
};

// Where the cursor goes once the file has no changes left
const landingAfter = (ui, rel, items) => {
  const { pane } = ui.nav;
  if (pane === 'files') return () => selectNextFileAfter(ui, rel);
  if (pane === 'unit') return () => settleUnit(ui, rel);
  const next = successorOf(ui.items, items);
  return () => landOn(ui, next);
};

const askDiscard = (ui) => {
  const rel = targetRel(ui);
  const why = refusal(ui, rel);
  if (why) {
    ui.status = why;
    return;
  }
  ui.discarding = rel;
  ui.status = '';
  ui.mode = 'confirmDiscard';
};

const cancelDiscard = (ui) => {
  ui.discarding = '';
  ui.mode = 'review';
};

const confirmDiscard = (ui) => {
  const rel = ui.discarding;
  cancelDiscard(ui);
  const why = refusal(ui, rel);
  if (why) {
    ui.status = why;
    return;
  }
  const items = itemsOf(ui, rel);
  const land = landingAfter(ui, rel, items);
  const write = (top) => ui.repo.discardFile(top, rel);
  const after = () => {
    for (const item of items) {
      if (needsReload(item)) ui.collection.dismiss(item);
    }
    ui.reloadAfterChange(land);
  };
  ui.ops.track(ui.ops.apply('discarded', write, after));
};

module.exports = { askDiscard, confirmDiscard, cancelDiscard };
