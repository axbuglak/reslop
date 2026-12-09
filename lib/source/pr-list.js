'use strict';

const DEFAULT_LIMIT = 200;
const PAGE_SIZE = 100;

const STATES = ['open', 'closed', 'all'];

// Reads pages until `limit` entries; `more` says the host has more than were
// read
const readPages = async (client, url, request, limit = DEFAULT_LIMIT) => {
  const entries = [];
  let next = url;
  let more = false;
  while (next) {
    const page = await client.request(next, { ...request, method: 'GET' });
    const found = client.parseJson(page.body, 'list payload', Array.isArray);
    entries.push(...found);
    next = client.nextPage(page.headers, next);
    if (entries.length >= limit) {
      more = Boolean(next) || entries.length > limit;
      break;
    }
  }
  return { entries: entries.slice(0, limit), more };
};

const byUpdated = (left, right) => right.updated - left.updated;

const sortRows = (rows) => rows.slice().sort(byUpdated);

const timeText = (epoch) => {
  const at = new Date(epoch);
  const pad = (value) => `${value}`.padStart(2, '0');
  return `${pad(at.getHours())}:${pad(at.getMinutes())}`;
};

const CODE_HEAD = /^[A-Z]+_/;

// One short line for what went wrong, for the status line; no token and no
// header is ever part of it
const listFailure = (error, context = {}) => {
  const { token = false, tokenName = 'a token' } = context;
  const code = `${error?.code ?? ''}`.replace(CODE_HEAD, '');
  if (code === 'NOT_FOUND') {
    const hint = token ? '' : ` (set ${tokenName})`;
    return `repository not found or private${hint}`;
  }
  if (code === 'AUTH') return 'the token was refused';
  if (code === 'RATE_LIMIT') {
    const reset = error.reset ? `, resets at ${timeText(error.reset)}` : '';
    return `rate limit reached${reset}`;
  }
  if (code === 'NETWORK') return 'offline: the host cannot be reached';
  return `${error?.message ?? 'request failed'}`;
};

module.exports = {
  DEFAULT_LIMIT,
  PAGE_SIZE,
  STATES,
  readPages,
  sortRows,
  listFailure,
};
