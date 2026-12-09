'use strict';

const { errorMessage } = require('../common/utilities.js');
const { prRepository } = require('../source/pr-repo.js');
const { STATES, listFailure } = require('../source/pr-list.js');
const { tokenFor, tokenName, fetchList } = require('../source/pr-fetch.js');
const { cacheKey, readList, writeList } = require('../source/pr-cache.js');

const LOAD_TIMEOUT_MS = 30 * 1000;
const HANDOFF_WATCH_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PREFS = { state: 'open', ttlMinutes: 5, limit: 200 };

// The pull requests or merge requests of the repository. Nothing is asked of
// the host before the screen is opened.
class PrController {
  constructor(ui) {
    this.ui = ui;
    this.timeoutMs = LOAD_TIMEOUT_MS;
    this.reset();
  }

  reset() {
    if (this.controller) this.controller.abort();
    this.job = (this.job ?? 0) + 1;
    this.controller = null;
    this.filter = '';
    this.data = null;
    this.message = '';
    this.loading = false;
    this.memory = new Map();
    this.opening = false;
  }

  prefs() {
    return this.ui.prPrefs ?? DEFAULT_PREFS;
  }

  env() {
    return this.ui.settingsEnv ?? process.env;
  }

  now() {
    return (this.ui.npmCache?.now ?? Date.now)();
  }

  rows() {
    return this.data ? this.data.rows : [];
  }

  selected() {
    return this.rows()[this.ui.nav.prsCursor] ?? null;
  }

  // Stops a request that is running; its answer is dropped
  abort() {
    this.job += 1;
    this.loading = false;
    if (!this.controller) return;
    this.controller.abort();
    this.controller = null;
  }

  open() {
    const ui = this.ui;
    if (ui.mode !== 'review') return;
    if (!this.filter) this.filter = this.prefs().state;
    ui.nav.prsCursor = 0;
    ui.nav.openList('prs');
    ui.status = '';
    this.start(false);
  }

  start(force) {
    const ui = this.ui;
    ui.ops.track(this.load(force));
  }

  cycleState() {
    const at = STATES.indexOf(this.filter);
    this.filter = STATES[(at + 1) % STATES.length];
    this.data = null;
    this.ui.nav.prsCursor = 0;
    this.ui.status = `pull requests: ${this.filter}`;
    this.start(false);
  }

  refresh(force = true) {
    this.start(force);
  }

  move(delta) {
    const nav = this.ui.nav;
    nav.moveList(delta, this.rows().length, false);
    this.ui.status = '';
  }

  kept(key) {
    const ttlMinutes = this.prefs().ttlMinutes;
    if (!ttlMinutes) return null;
    const held = this.memory.get(key);
    const maxAge = ttlMinutes * 60 * 1000;
    if (held && this.now() - held.savedAt < maxAge) return held;
    const cache = this.ui.npmCache;
    if (!cache) return null;
    return readList(key, { ...cache, ttlMinutes });
  }

  remember(key, list) {
    const savedAt = this.now();
    this.memory.set(key, { ...list, savedAt });
    const cache = this.ui.npmCache;
    if (cache && this.prefs().ttlMinutes) writeList(key, list, cache);
  }

  show(list) {
    this.data = { rows: list.rows, more: list.more };
    this.message = '';
    this.ui.status = '';
    this.clampCursor();
  }

  clampCursor() {
    const nav = this.ui.nav;
    const last = Math.max(0, this.rows().length - 1);
    if (nav.prsCursor > last) nav.prsCursor = last;
  }

  fail(text) {
    this.message = text;
    this.ui.status = text;
  }

  async load(force) {
    const found = prRepository(this.ui.top);
    if (found.error) {
      this.data = null;
      return void this.fail(found.error);
    }
    const { repo } = found;
    const token = tokenFor(repo, this.env());
    const key = cacheKey(repo, this.filter, token);
    const kept = force ? null : this.kept(key);
    if (kept) return void this.show(kept);
    await this.request(repo, token, key);
  }

  // One request at a time; a newer one drops the answer of the older
  async request(repo, token, key) {
    const ui = this.ui;
    this.abort();
    const controller = new AbortController();
    this.controller = controller;
    const job = this.job;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);
    timer.unref();
    this.loading = true;
    this.message = '';
    ui.paint();
    const options = {
      fetch: ui.fetchImpl ?? undefined,
      token,
      signal: controller.signal,
      state: this.filter,
      limit: this.prefs().limit,
    };
    try {
      const list = await fetchList(repo, options);
      if (job !== this.job) return;
      this.remember(key, list);
      this.show(list);
    } catch (error) {
      if (job !== this.job) return;
      const name = tokenName(repo);
      const reason = listFailure(error, {
        token: Boolean(token),
        tokenName: name,
      });
      this.fail(timedOut ? 'timed out' : reason);
    } finally {
      clearTimeout(timer);
      if (job === this.job) {
        this.loading = false;
        this.controller = null;
        ui.paint();
      }
    }
  }

  // Enter: the pull request opens in the view of changes and comments, and
  // Esc there comes back to the list
  openSelected() {
    const row = this.selected();
    if (!row || this.opening) return;
    this.ui.ops.hold(this.openRow(row));
  }

  async openRow(row) {
    const ui = this.ui;
    if (!ui.openChange) {
      ui.status = 'cannot open a pull request here';
      return;
    }
    this.opening = true;
    const info = { ...row };
    ui.lifecycle.ignoreWatch(HANDOFF_WATCH_MS);
    ui.term.pause();
    try {
      await ui.openChange(row.url, info);
      ui.status = '';
    } catch (error) {
      ui.status = errorMessage(error);
    } finally {
      this.opening = false;
      ui.term.resume();
      ui.lifecycle.ignoreWatch(0);
    }
    // R in the pull request view ended it to start the merge here
    if (info.resolveRequested) await ui.conflicts.prepare(row);
  }

  view() {
    const rows = this.rows();
    const last = Math.max(0, rows.length - 1);
    const cursor = Math.min(this.ui.nav.prsCursor, last);
    return {
      rows,
      cursor,
      filter: this.filter || this.prefs().state,
      loading: this.loading,
      message: this.message,
      more: this.data ? this.data.more : false,
      loaded: this.data !== null,
      now: this.now(),
    };
  }
}

module.exports = { PrController };
