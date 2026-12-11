'use strict';

const { listPath, isTaskItem, isFileView } = require('../common/files.js');
const { focusItem } = require('./unit.js');

// The change the cursor goes to when `targets` leave the list: the first one
// after them, else the last one before them. A `within` path keeps it in
// that file.
const successorOf = (items, targets, within = '') => {
  const gone = new Set(targets);
  const listed = items.filter((item) => {
    if (isTaskItem(item)) return false;
    return !within || listPath(item) === within;
  });
  const first = listed.findIndex((item) => gone.has(item));
  if (first < 0) return null;
  let last = first;
  listed.forEach((item, at) => {
    if (gone.has(item)) last = at;
  });
  const after = listed.slice(last + 1).find((item) => !gone.has(item));
  if (after) return after;
  const before = listed.slice(0, first).reverse();
  return before.find((item) => !gone.has(item)) ?? null;
};

// Puts the cursor on a change found again after a reload
const landOn = (ui, item) => {
  if (!item) return;
  const index = ui.collection.findRestoredIndex(item);
  if (index < 0) return;
  const nav = ui.nav;
  nav.index = index;
  nav.scroll = 0;
  nav.clearSelection();
  ui.syncReviewPath();
  ui.syncFileCursor();
  if (isFileView(nav.pane)) focusItem(ui, ui.items[index]);
};

module.exports = { successorOf, landOn };
