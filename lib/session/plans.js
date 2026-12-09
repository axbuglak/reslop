'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { visibleWidth } = require('../term/ansi.js');
const { padVisible } = require('../render/primitives.js');
const review = require('../review/review.js');
const { parseReview, reviewProgress, frontmatterStatus } = review;
const { planNameOf, planPathOf } = review;
const { trimText } = require('../common/utilities.js');

// The plan name of a combo label, a name, or with the root a file path
const planKey = (value, root = '') => {
  const text = trimText(value);
  if (!text) return '';
  const gap = text.indexOf('  ');
  if (gap > 0) return text.slice(0, gap);
  if (!path.isAbsolute(text)) return text;
  return root ? planNameOf(root, text) : path.basename(text);
};

const isLive = (store, file) => {
  const live = store ? store.reviewPath : '';
  return Boolean(live) && path.resolve(live) === path.resolve(file);
};

const planState = (file, store) => {
  if (isLive(store, file)) {
    const status = trimText(store.status) || 'editing';
    return { status, ...reviewProgress(store) };
  }
  try {
    const text = fs.readFileSync(file, 'utf8');
    const parsed = parseReview(text, file);
    const progress = reviewProgress(parsed);
    const fallback = progress.total ? 'editing' : '';
    const status = frontmatterStatus(text) ? parsed.status : fallback;
    return { status, done: progress.done, total: progress.total };
  } catch {
    return null;
  }
};

const planPart = (root, name, store) => {
  const base = planKey(name);
  if (!base) return null;
  const state = planState(planPathOf(root, base), store);
  if (!state || !state.status) return { name: base, status: '', progress: '' };
  const progress = `${state.done}/${state.total}`;
  return { name: base, status: state.status, progress };
};

const planLabel = (part) => {
  if (!part.status) return part.name;
  return `${part.name}  ${part.status}  ${part.progress}`;
};

const alignPlanLabels = (parts) => {
  let nameW = 0;
  let statusW = 0;
  for (const part of parts) {
    if (!part.status) continue;
    nameW = Math.max(nameW, visibleWidth(part.name));
    statusW = Math.max(statusW, visibleWidth(part.status));
  }
  return parts.map((part) => {
    if (!part.status) return part.name;
    const name = padVisible(part.name, nameW, 'end');
    const status = padVisible(part.status, statusW, 'end');
    return planLabel({ name, status, progress: part.progress });
  });
};

module.exports = {
  planKey,
  planPart,
  planLabel,
  alignPlanLabels,
};
