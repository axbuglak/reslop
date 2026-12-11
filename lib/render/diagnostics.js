'use strict';

const { THEME, CODE_FG, paint, truncateVisible } = require('../term/ansi.js');

const MARK = '●';

const FG = {
  error: () => THEME.errorFg,
  warn: () => THEME.warnFg,
  info: () => THEME.shaFg,
};

// The second cell of the gutter of a line that has a diagnostic; a line with
// a task keeps its own mark. `label` is the two cells the gutter would have.
const paintDiagMark = (label, line, style, markW, color) => {
  const found = line.diag;
  if (!found || line.task || markW < 2) return '';
  const first = paint(label[0], CODE_FG.punct, style.baseBg, color);
  return first + paint(MARK, FG[found.severity]?.(), style.baseBg, color, true);
};

// The message of the line of the cursor for the status line, or `null`
const diagnosticNote = (view, room) => {
  const row = view.unitLines?.[view.unitLine];
  const found = row?.diag;
  if (!found || room < 8) return null;
  const text = `${found.severity} L${found.line}: ${found.message}`;
  const source = found.source ? ` [${found.source}]` : '';
  const fg = FG[found.severity]?.() ?? THEME.chromeFg;
  return { text: truncateVisible(`${text}${source}`, room), fg };
};

module.exports = { paintDiagMark, diagnosticNote };
