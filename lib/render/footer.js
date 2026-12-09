'use strict';

const ansi = require('../term/ansi.js');
const { THEME, paint, visibleWidth } = ansi;
const actions = require('../input/actions.js');
const { ACTION_IDS, actionLetter, isFixupCommit, ctrlLetterAt } = actions;
const { DASH_IDS, buttonWord } = actions;
const { FILES_GIT_DISABLED } = actions;
const { diffGitDisabled, branchGitDisabled, commitGitDisabled } = actions;
const { entryHasDiff, lineHasDiff, withoutMoves, withoutDiscard } = actions;
const files = require('../common/files.js');
const { isTasksEntry, isMultiselect } = files;
const primitives = require('./primitives.js');
const { fill, isTaskView } = primitives;
const { wholeCommitMessage } = require('./commits.js');
const { selectedFile, selectedBranch, selectedCommit } = require('./header.js');

const BUTTON_LEAD = ' ';

const BUTTON_GAP = '  ';

const HINT_ONLY = ['taskNudge'];

const BUTTON_EDGE = 1;

const BACK_ARROW = '🢐';

const BACK_KEY = 'esc';

const BUTTON_MARK = {
  bgRgb: THEME.buttonBg,
  fgRgb: THEME.buttonFg,
  hotFg: THEME.buttonHotFg,
  missFg: THEME.buttonHotFg,
  missBold: true,
};

const QUIT_MARK = {
  bgRgb: THEME.chromeBg,
  fgRgb: THEME.mutedFg,
  hotFg: THEME.warnFg,
  missFg: THEME.mutedFg,
  missBold: false,
};

const SAVE_HINT = 'Press **Ctrl-S** or **Enter** at EOF to save';

const HINT_HOT_FG = 0xff;

const GIT_RANGE = ['add', 'unstage', 'revert', 'ignore'];

const PACKAGE_ROW_ACTIONS = ['packageDrop', 'packageWanted', 'packageLatest'];

const GIT_FOOTER = ['add', 'unstage', 'revert', 'ignore'];

// A file or a block can be discarded whole. Writes of a view that cannot
// change anything are dimmed.
const FILE_FOOTER = ['add', 'unstage', 'revert', 'discardFile', 'ignore'];
const CHANGE_WRITES = [...GIT_FOOTER, 'resolve', 'discardFile'];

const CONFLICT_MARK = /^<{7,}(?: |$)/;

const itemHasConflict = (item) => {
  const lines = item && item.hunk ? item.hunk.lines : null;
  if (!lines) return false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.type !== 'del' && CONFLICT_MARK.test(line.text ?? '')) return true;
  }
  return false;
};

const withResolve = (off, item) => {
  if (itemHasConflict(item) || off.includes('resolve')) return off;
  return off.concat('resolve');
};

const FOOTER_EXTRA = {
  repos: ['worktreeNew', 'worktreeDrop'],
  settings: ['settingsChange', 'settingsLevel', 'settingsClear'],
  prs: ['prResolve', 'prFilter', 'prRefresh'],
  dashboard: ['pull', 'push'],
  unit: [
    'add',
    'unstage',
    'revert',
    'discardFile',
    'resolve',
    'blockTask',
    'code',
    'lines',
  ],
  files: [...FILE_FOOTER, 'resolve', 'code'],
  diff: [...FILE_FOOTER, 'resolve', 'blockTask', 'code', 'layout', 'lines'],
  branches: ['newBranch', 'worktreeBranch', 'rebase', 'drop', 'pull', 'push'],
  trees: ['worktreeNew', 'worktreeDrop', 'pull', 'push'],
  npmLog: ['npmVerbose', 'npmStop', 'npmRerun'],
  npmFailedLog: ['npmVerbose', 'npmTask', 'npmRerun'],
  npm: ['npmEdit', 'npmNew', 'npmDrop', 'npmLogs'],
  packages: [
    'packageNew',
    'packageDrop',
    'packageWanted',
    'packageLatest',
    'packageCheck',
  ],
  tasks: [
    'taskNew',
    'taskDrop',
    'taskExpand',
    'blockMenu',
    'taskDone',
    'taskPriority',
    'taskGroup',
    'taskImport',
    'taskFind',
    'taskOpen',
    'taskNudge',
  ],
};

const COMMIT_TAIL = ['reword', 'updateTime', 'drop', 'view', 'pull', 'push'];

const buttonGap = (index) => (index ? BUTTON_GAP : BUTTON_LEAD);

const hintBody = (mark) => `${mark}${BACK_KEY}`;

const buttonLabel = (id, short, keymap) =>
  short ? actionLetter(id, keymap) : buttonWord(id, keymap);

const paintBackHint = (color, mark) => {
  const bgRgb = THEME.buttonBg;
  const rest = hintBody(mark).slice(mark.length);
  const arrow = paint(mark, THEME.buttonHotFg, bgRgb, color, true);
  return arrow + paint(rest, THEME.buttonFg, bgRgb, color);
};

// `^r` in `^import`: the caret and the letter are hot
const paintCtrlWord = (label, at, color, mark) => {
  const hot = (text) => paint(text, mark.hotFg, mark.bgRgb, color, true);
  const cold = (text) => paint(text, mark.fgRgb, mark.bgRgb, color);
  return (
    hot('^') +
    cold(label.slice(1, at)) +
    hot(label[at]) +
    cold(label.slice(at + 1))
  );
};

const paintMarkedWord = (label, letter, color, mark) => {
  const ctrl = label.startsWith(letter) ? -1 : ctrlLetterAt(label, letter);
  if (ctrl > 0) return paintCtrlWord(label, ctrl, color, mark);
  const at = label.indexOf(letter);
  if (at < 0) {
    return paint(label, mark.missFg, mark.bgRgb, color, mark.missBold);
  }
  const before = label.slice(0, at);
  const hot = label.slice(at, at + letter.length);
  const after = label.slice(at + letter.length);
  let out = paint(before, mark.fgRgb, mark.bgRgb, color);
  out += paint(hot, mark.hotFg, mark.bgRgb, color, true);
  return out + paint(after, mark.fgRgb, mark.bgRgb, color);
};

const footerIds = (hidden, extra, backId, globals, tail, after) => {
  const ids = backId ? [backId] : [];
  const push = (id) => {
    if (!ids.includes(id)) ids.push(id);
  };
  for (const add of extra) push(add);
  for (const id of globals) push(id);
  if (tail) {
    for (const id of ACTION_IDS) {
      if (id === 'quit' || hidden.includes(id) || ids.includes(id)) continue;
      ids.push(id);
    }
  }
  for (const id of after) push(id);
  return ids;
};

// `look` is how the footer is drawn: the id of its back button, the mark of
// that button and the keymap whose keys the buttons show
const buttonPiece = (id, index, short, look) => {
  const { backId, mark, keymap } = look;
  const back = id === backId;
  const letter = back ? BACK_KEY : actionLetter(id, keymap);
  const label = back ? hintBody(mark) : buttonLabel(id, short, keymap);
  const gap = buttonGap(index);
  return {
    id,
    piece: `${gap}${label}`,
    gap,
    letter,
    label,
    back,
    mark: back ? mark : '',
  };
};

// `short` is true for all, false for none, or how many of the last ids go
// to their key letter
const packGroup = (ids, short, start, look) => {
  const parts = [];
  const from = typeof short === 'number' ? ids.length - short : 0;
  for (let i = 0; i < ids.length; i++) {
    const own = short === true || (typeof short === 'number' && i >= from);
    parts.push(buttonPiece(ids[i], start + i, own, look));
  }
  return parts;
};

const groupWidth = (parts) => {
  let width = 0;
  for (const part of parts) width += visibleWidth(part.piece);
  return width;
};

const placeGroup = (parts, hits, disabled, x) => {
  const placed = [];
  let cursor = x;
  for (const part of parts) {
    const width = visibleWidth(part.piece);
    const off = disabled.includes(part.id);
    const hint = HINT_ONLY.includes(part.id);
    if (!off && !hint) {
      hits.push({ id: part.id, x0: cursor, x1: cursor + width });
    }
    placed.push({ ...part, disabled: off });
    cursor += width;
  }
  return { placed, cursor };
};

const splitFooter = (ids, options, limit) => {
  const { disabled = [], backId = '', mark = BACK_ARROW } = options;
  const { globals = [], after = [], keymap } = options;
  const look = { backId, mark, keymap };
  const rightIds = [];
  for (const id of globals.concat(after)) {
    if (ids.includes(id) && !rightIds.includes(id)) rightIds.push(id);
  }
  const leftIds = ids.filter((id) => !rightIds.includes(id));
  const pack = (leftShort, rightShort) => {
    const left = packGroup(leftIds, leftShort, 0, look);
    const start = left.length ? 1 : 0;
    const right = packGroup(rightIds, rightShort, start, look);
    return { left, right };
  };
  const wide = (packed) =>
    groupWidth(packed.left) + groupWidth(packed.right) > limit;
  // The screen keys go to letters first, then the actions one at a time
  // from the right, so the ones on the left keep their words
  let packed = pack(false, false);
  if (wide(packed)) packed = pack(false, true);
  for (let count = 1; wide(packed) && count <= leftIds.length; count++) {
    packed = pack(count, true);
  }
  const left = packed.left.slice();
  const right = packed.right.slice();
  while (groupWidth(left) + groupWidth(right) > limit && left.length) {
    left.pop();
  }
  while (groupWidth(left) + groupWidth(right) > limit && right.length) {
    right.pop();
  }
  const hits = [];
  const leftPlace = placeGroup(left, hits, disabled, 0);
  const parts = leftPlace.placed;
  let x = leftPlace.cursor;
  const gap = Math.max(0, limit - x - groupWidth(right));
  if (gap && right.length) {
    parts.push({ spacer: true, piece: ' '.repeat(gap) });
    x += gap;
  }
  const rightPlace = placeGroup(right, hits, disabled, x);
  parts.push(...rightPlace.placed);
  return { hits, parts };
};

const layoutButtons = (width, options = {}) => {
  const { compact = false, hidden = [], extra = [], disabled = [] } = options;
  const { backId = '', mark = BACK_ARROW, globals = [] } = options;
  const { tail = true, after = [], keymap } = options;
  const look = { backId, mark, keymap };
  const ids = footerIds(hidden, extra, backId, globals, tail, after);
  const limit = Math.max(0, width - BUTTON_EDGE);
  if (globals.length || options.shrink) {
    return splitFooter(ids, options, limit);
  }
  const build = (short) => {
    const hits = [];
    const parts = [];
    let x = 0;
    for (const id of ids) {
      const part = buttonPiece(id, parts.length, short, look);
      const width = visibleWidth(part.piece);
      if (x + width > limit && parts.length) break;
      const off = disabled.includes(id);
      const hint = HINT_ONLY.includes(id);
      if (!off && !hint) hits.push({ id, x0: x, x1: x + width });
      parts.push({ ...part, disabled: off });
      x += width;
    }
    return { hits, parts };
  };
  if (compact) return build(true);
  const words = build(false);
  if (words.parts.length === ids.length) return words;
  return build(true);
};

const paintButtons = (layout, width, color) => {
  const fgRgb = THEME.buttonFg;
  const bgRgb = THEME.buttonBg;
  let out = '';
  let used = 0;
  for (let i = 0; i < layout.parts.length; i++) {
    const part = layout.parts[i];
    if (part.spacer) {
      out += paint(part.piece, fgRgb, bgRgb, color);
      used += visibleWidth(part.piece);
      continue;
    }
    const gap = part.gap ?? buttonGap(i);
    out += paint(gap, fgRgb, bgRgb, color);
    if (part.back) out += paintBackHint(color, part.mark);
    else if (part.disabled) out += paint(part.label, fgRgb, bgRgb, color);
    else out += paintMarkedWord(part.label, part.letter, color, BUTTON_MARK);
    used += visibleWidth(part.piece);
  }
  return out + fill(width - used, fgRgb, bgRgb, color);
};

const commitSaveHint = (view) => {
  const composing = view.mode === 'compose';
  const commit = view.compose?.kind === 'commit';
  const kind = view.compose?.commitKind;
  const whole = wholeCommitMessage(kind, view.commitView);
  return composing && commit && whole;
};

const paintSaveHintBar = (width, color) => {
  const bgRgb = THEME.buttonBg;
  const plain = `${BUTTON_LEAD}${SAVE_HINT.replaceAll('**', '')}`;
  const pad = Math.max(0, width - visibleWidth(plain));
  if (!color) return plain + ' '.repeat(pad);
  let out = paint(BUTTON_LEAD, THEME.buttonFg, bgRgb, color);
  const bits = SAVE_HINT.split('**');
  for (let i = 0; i < bits.length; i++) {
    const hot = i % 2 === 1;
    const tone = hot ? HINT_HOT_FG : THEME.buttonFg;
    out += paint(bits[i], tone, bgRgb, color, hot);
  }
  return out + fill(pad, THEME.buttonFg, bgRgb, color);
};

const paintFooter = (view, layout, width, color) => {
  if (commitSaveHint(view)) return paintSaveHintBar(width, color);
  return paintButtons(layout, width, color);
};

const footerHits = (view, layout) => (commitSaveHint(view) ? [] : layout.hits);

const fileNeedsAdd = (entry) =>
  entry.status !== 'staged' && entryHasDiff(entry);

const fileNeedsUnstage = (entry) =>
  entry.status === 'staged' || entry.status === 'partial';

const filesRangeDim = (view) => {
  const listed = view.files ?? [];
  const rows = view.listSelection
    .map((index) => listed[index])
    .filter((entry) => entry && !isTasksEntry(entry));
  if (!rows.length) return GIT_RANGE.concat('resolve');
  const off = ['resolve'];
  if (!rows.some(fileNeedsAdd)) off.push('add');
  if (!rows.some(fileNeedsUnstage)) off.push('unstage');
  if (!rows.some(entryHasDiff)) off.push('revert');
  return off;
};

const diffRangeDim = (view) => {
  const origins = view.listOrigins ?? [];
  if (!origins.length) return GIT_RANGE.concat('resolve');
  const off = ['resolve'];
  if (!origins.some((origin) => origin !== 'staged')) off.push('add');
  if (!origins.some((origin) => origin === 'staged')) off.push('unstage');
  return off;
};

const filesDim = (view) => {
  if (isMultiselect(view)) return filesRangeDim(view);
  const entry = selectedFile(view);
  if (isTasksEntry(entry)) return FILES_GIT_DISABLED.concat('resolve');
  const hasDiff = entryHasDiff(entry);
  const off = withoutDiscard(withoutMoves([], hasDiff), hasDiff);
  return withResolve(off, view.item);
};

const unitDim = (view) => {
  const marked = withResolve([...diffGitDisabled(view.item)], view.item);
  const off = withoutDiscard(marked, Boolean(view.item));
  const lines = view.unitLines;
  if (!lines || !lines.length) return off;
  const line = lines[view.unitLine ?? 0];
  return withoutMoves(off, lineHasDiff(line));
};

const commitRangeDim = (view) => {
  const rows = view.listSelection.map((index) => view.commits[index]);
  const shas = rows.filter((entry) => entry?.sha);
  const off = shas.length < 2 ? ['squash'] : [];
  if (!shas.length) off.push('drop', 'updateTime');
  return off;
};

const commitsDim = (view) => {
  if (isMultiselect(view)) return commitRangeDim(view);
  const canCommit = (view.counts?.staged ?? 0) > 0;
  const unstagedCurrent = !view.rev && !view.revShort;
  const target = { ...selectedCommit(view), canCommit, unstagedCurrent };
  return commitGitDisabled(target);
};

const packagesDim = (view) => {
  const listed = view.packages && view.packages.modules;
  const rows = listed && listed.packages ? listed.packages : [];
  if (isMultiselect(view)) {
    if (!view.listSelection.length) return PACKAGE_ROW_ACTIONS;
    const transitive = view.listSelection.some(
      (index) => rows[index]?.transitive,
    );
    return transitive ? ['packageDrop'] : [];
  }
  const cursor = view.packagesCursor ?? 0;
  const onRow = rows.length > 0 && cursor < rows.length;
  if (!onRow) return PACKAGE_ROW_ACTIONS;
  const row = rows[cursor];
  return row && row.transitive ? ['packageNew', 'packageDrop'] : [];
};

const npmDim = (view) => {
  if (view.npmView) return view.npmRunning ? [] : ['npmStop'];
  if (isMultiselect(view) && view.npmFocus !== 'runs') {
    const rows = view.npmCommands ?? [];
    const chosen = (index) => rows[index]?.kind === 'script';
    return view.listSelection.some(chosen) ? [] : ['npmDrop'];
  }
  return view.npmLogs ? [] : ['npmLogs'];
};

// What the pane of the conflicts offers at each of its steps
const CONFLICT_FOOTER = {
  files: ['cfPr', 'cfBase', 'cfBoth', 'cfBothBase', 'open'],
  file: [
    'cfPr',
    'cfBase',
    'cfBoth',
    'cfBothBase',
    'cfEdit',
    'cfPrev',
    'cfNext',
  ],
  done: ['open'],
};

const conflictsFooter = (view) =>
  CONFLICT_FOOTER[view.conflicts?.step] ?? CONFLICT_FOOTER.files;

const FOOTER_DIM = {
  files: filesDim,
  unit: unitDim,
  diff: (view) => {
    if (isMultiselect(view)) return diffRangeDim(view);
    const off = withResolve(diffGitDisabled(view.item), view.item);
    return withoutDiscard(off, Boolean(view.item));
  },
  branches: (view) => {
    if (isMultiselect(view)) {
      return view.listSelection.length ? [] : ['drop'];
    }
    return branchGitDisabled(selectedBranch(view));
  },
  commits: commitsDim,
  packages: packagesDim,
  npm: npmDim,
};

const dimFooterActions = (view) => {
  const pick = FOOTER_DIM[view.pane ?? 'diff'];
  const base = pick ? pick(view) : [];
  const off = view.prResolveOff ? [...base, 'prResolve'] : base;
  return view.readOnly === true ? off.concat(CHANGE_WRITES) : off;
};

const commitFooter = (view) => {
  const head = ['newCommit'];
  if (isFixupCommit(selectedCommit(view))) head.push('apply');
  return head.concat(COMMIT_TAIL);
};

const paneFooterActions = (view) => {
  const { pane } = view;
  if (isMultiselect(view)) {
    if (pane === 'commits') {
      return ['squash', 'updateTime', 'drop', 'view', 'pull'];
    }
    if (pane === 'branches') return ['drop', 'pull'];
    if (pane === 'packages') {
      return ['packageDrop', 'packageWanted', 'packageLatest'];
    }
    if (pane === 'files' || pane === 'diff') return GIT_RANGE;
    if (pane === 'npm') {
      return view.npmFocus === 'runs' ? [] : ['npmDrop'];
    }
  }
  if (pane === 'branches' && view.treeFocus) return FOOTER_EXTRA.trees;
  if (pane === 'npm' && view.npmView) {
    return view.npmCanSolve ? FOOTER_EXTRA.npmFailedLog : FOOTER_EXTRA.npmLog;
  }
  if (pane === 'npm') return FOOTER_EXTRA.npm;
  if (pane === 'commits') return commitFooter(view);
  if (pane === 'conflicts') return conflictsFooter(view);
  const listed = FOOTER_EXTRA[pane];
  if (listed) return listed;
  if (isTaskView(view)) return FOOTER_EXTRA.tasks;
  return GIT_FOOTER;
};

// The pull request view offers its conflicts too, where it has any
const extraFooterActions = (view) => {
  const extra = paneFooterActions(view);
  const shows = view.prResolve && view.pane !== 'prs' && !isMultiselect(view);
  return shows ? [...extra, 'prResolve'] : extra;
};

const footerLayout = (view, width) => {
  const extra = extraFooterActions(view);
  const disabled = dimFooterActions(view);
  const backId = 'back';
  // Letters type on the tasks screen, so it has no screen keys
  const keyless = ['repos', 'tasks', 'conflicts'].includes(view.pane);
  const globals = keyless ? [] : DASH_IDS;
  const tail = false;
  const shrink = view.pane === 'tasks';
  const keymap = view.keymap;
  const options = { extra, disabled, backId, globals, tail, shrink, keymap };
  return layoutButtons(width, options);
};

module.exports = {
  QUIT_MARK,
  paintMarkedWord,
  layoutButtons,
  paintFooter,
  footerHits,
  dimFooterActions,
  extraFooterActions,
  footerLayout,
};
