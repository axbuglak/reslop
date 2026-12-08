'use strict';

// The keys a keymap changes. For an action it moves, `from` is its key in the
// default keymap, `key` its key here and `caption` the word the footer shows
// with that key marked in it. The vim keymap gives `l` to the move right.
const KEYMAPS = {
  default: {},
  vim: {
    npmLogs: { from: 'l', key: 'L', caption: 'cLeanup' },
    packageLatest: { from: 'l', key: 'L', caption: 'Latest' },
    agentAuth: { from: 'l', key: 'L', caption: 'Login' },
  },
};

// What the movement keys of the vim keymap press, the arrows and End
const VIM_MOVES = {
  h: 'left',
  j: 'down',
  k: 'up',
  l: 'right',
  G: 'end',
};

const movedAction = (keymap, id) => {
  const moved = Object.hasOwn(KEYMAPS, keymap) ? KEYMAPS[keymap] : {};
  return Object.hasOwn(moved, id) ? moved[id] : null;
};

// The key that does the same in the default keymap
const baseKey = (keymap, key) => {
  const moved = Object.hasOwn(KEYMAPS, keymap) ? KEYMAPS[keymap] : {};
  const entry = Object.values(moved).find((item) => item.key === key);
  return entry ? entry.from : key;
};

const vimMove = (key) =>
  Object.hasOwn(VIM_MOVES, key) ? VIM_MOVES[key] : null;

module.exports = { movedAction, baseKey, vimMove };
