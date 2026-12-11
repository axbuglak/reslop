'use strict';

const { shown, worstByLine } = require('./model.js');

const KEEP = 16;

// Diagnostics for the file that is on the screen. The screen needs them at
// once, so a lookup answers from memory (`null` while they are asked, then
// the screen is painted again when the answer comes). `diagnose` takes
// `{ root, rel, signal }` and gives the list of a file, or `null`.
class Diagnostics {
  constructor(ui, diagnose) {
    this.ui = ui;
    this.diagnose = diagnose ?? null;
    this.entries = new Map();
    this.stopper = new AbortController();
  }

  // Only the files of the worktree: what a commit, a pull request or the
  // index holds is not on the disk as it is shown
  enabled() {
    const { ui } = this;
    const local = !ui.rev && !ui.revShort && !ui.change;
    return this.diagnose !== null && ui.diagnosticsOn !== false && local;
  }

  // The diagnostics of a file with this text, if they are known
  of(rel, text) {
    if (!this.enabled() || !rel || !text) return null;
    const entry = this.entries.get(rel);
    if (entry && entry.text === text) return entry.list;
    this.ask(rel, text);
    return null;
  }

  ask(rel, text) {
    const entry = { text, list: null };
    this.entries.delete(rel);
    this.entries.set(rel, entry);
    if (this.entries.size > KEEP) {
      this.entries.delete(this.entries.keys().next().value);
    }
    const done = (list) => {
      if (this.entries.get(rel) !== entry) return;
      // No answer: the next lookup asks again, the runner knows what failed
      if (!list) return void this.entries.delete(rel);
      entry.list = shown(list);
      if (entry.list.length) this.ui.paint();
    };
    const { top } = this.ui;
    const input = { root: top, rel, signal: this.stopper.signal };
    this.ui.ops.track(this.diagnose(input).then(done, () => done(null)));
  }

  // The rows of the file view get the diagnostic of their line
  mark(rel, text, rows) {
    const list = this.of(rel, text);
    if (!list || !list.length) return rows;
    const worst = worstByLine(list);
    for (const row of rows) {
      const found = row.type === 'del' ? null : worst.get(row.newNo);
      if (found) row.diag = found;
    }
    return rows;
  }

  // Ends the runs that are going on, when the screen closes
  stop() {
    this.stopper.abort();
    this.stopper = new AbortController();
  }
}

module.exports = { Diagnostics };
