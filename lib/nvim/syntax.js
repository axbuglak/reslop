'use strict';

const { tokensText } = require('../highlight/highlight.js');

const KEEP = 16;

// Syntax from nvim for the files that are on the screen. The screen needs it
// at once, so a lookup answers from memory (`null` while nvim is asked, then
// the screen is painted again when the answer comes). `capture` takes
// `{ text, name }` and gives the tokens of every line, or `null`.
class Syntax {
  constructor(ui, capture) {
    this.ui = ui;
    this.capture = capture ?? null;
    this.entries = new Map();
    this.abort = new AbortController();
  }

  // Ends the nvim runs in flight (the screen is closed)
  stop() {
    this.abort.abort();
    this.abort = new AbortController();
  }

  enabled() {
    return this.capture !== null && this.ui.nvimSyntax !== false;
  }

  // The tokens of every line of the text of a file, if they are known
  tokensOf(rel, text) {
    if (!this.enabled() || !rel || !text) return null;
    const entry = this.entries.get(rel);
    if (entry && entry.text === text) return entry.lines;
    this.ask(rel, text);
    return null;
  }

  ask(rel, text) {
    const entry = { text, lines: null };
    this.entries.delete(rel);
    this.entries.set(rel, entry);
    if (this.entries.size > KEEP) {
      this.entries.delete(this.entries.keys().next().value);
    }
    const done = (lines) => {
      entry.lines = lines;
      if (lines && this.entries.get(rel) === entry) this.ui.paint();
    };
    const input = { text, name: rel, signal: this.abort.signal };
    const asked = this.capture(input).then(done, () => {});
    this.ui.ops.track(asked);
  }

  // The rows of the file view get the tokens of nvim where they fit the text
  mark(rel, text, rows) {
    const lines = this.tokensOf(rel, text);
    if (!lines) return rows;
    for (const row of rows) {
      const tokens = row.type === 'del' ? null : lines[row.newNo - 1];
      if (tokens && tokensText(tokens) === row.text) row.tokens = tokens;
    }
    return rows;
  }
}

module.exports = { Syntax };
