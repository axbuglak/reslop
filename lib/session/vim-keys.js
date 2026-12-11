'use strict';

const { baseKey, vimMove } = require('../input/keymaps.js');
const { isFileView } = require('../common/files.js');

const SECOND_KEY = 'vim-g';
const SECOND_KEY_MS = 400;

// In the whole file j and k move the cursor, not the selection
const LINE_KEYS = ['j', 'k'];

// The vim keymap: it turns the movement keys into the arrows before a
// screen reads them, and waits a moment for the second key of `gg`
class VimKeys {
  constructor(ui) {
    this.ui = ui;
    this.pending = false;
  }

  active() {
    return this.ui.keymap === 'vim';
  }

  wait() {
    this.pending = true;
    const forget = () => {
      this.pending = false;
    };
    this.ui.term.later(SECOND_KEY, forget, SECOND_KEY_MS);
  }

  forget() {
    this.pending = false;
    this.ui.term.cancel(SECOND_KEY);
  }

  // The key a screen acts on, or null while a lone `g` waits for its pair
  translate(key) {
    if (!this.active()) return key;
    const second = this.pending;
    this.forget();
    if (key === 'g') {
      if (second) return 'home';
      this.wait();
      return null;
    }
    if (isFileView(this.ui.pane) && LINE_KEYS.includes(key)) return key;
    return vimMove(key) ?? baseKey('vim', key);
  }
}

module.exports = { VimKeys, SECOND_KEY };
