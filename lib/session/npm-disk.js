'use strict';

const { readReports, writeReports } = require('../deps/report-cache.js');

const DEFAULT_TTL_MINUTES = 720;

const KINDS = ['audit', 'outdated'];

// The reports of npm kept on disk between runs. `ui.npmCache` switches it on
// and carries what it needs: `env` (the folders), and for tests `now` and
// `platform`. `known` holds the reports that the current load took from disk.
class NpmDiskCache {
  constructor(ui) {
    this.ui = ui;
    this.known = null;
  }

  options() {
    const cache = this.ui.npmCache;
    if (!cache) return null;
    const ttlMinutes = this.ui.npmPrefs?.ttlMinutes ?? DEFAULT_TTL_MINUTES;
    return { ...cache, ttlMinutes };
  }

  // The kept reports that answer every wanted kind, or null
  take(root, wants) {
    const options = this.options();
    this.known = null;
    if (!options) return null;
    const kinds = KINDS.filter((kind) => wants[kind]);
    this.known = readReports(root, kinds, options);
    return this.known;
  }

  // Reports that came from disk are not written back: that would renew them
  save(root, reports) {
    const options = this.options();
    if (!options || this.known) return false;
    return writeReports(root, reports, options);
  }
}

module.exports = { NpmDiskCache };
