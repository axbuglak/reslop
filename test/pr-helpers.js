'use strict';

const { jsonResponse } = require('./helpers.js');

const SNAKE = /[A-Z]/g;

// The hosts name their fields in snake case; the tests write them in camel
// case and the answers are converted
const snake = (value) => {
  if (Array.isArray(value)) return value.map(snake);
  if (value === null || typeof value !== 'object') return value;
  const out = {};
  for (const [key, entry] of Object.entries(value)) {
    out[key.replace(SNAKE, (letter) => `_${letter.toLowerCase()}`)] =
      snake(entry);
  }
  return out;
};

// One entry of the list of pull requests of GitHub
const pull = (number, extra = {}) =>
  snake({
    number,
    title: `change ${number}`,
    state: 'open',
    draft: false,
    user: { login: 'ada' },
    head: { ref: `topic-${number}`, repo: { fullName: 'acme/widgets' } },
    base: { ref: 'main', repo: { fullName: 'acme/widgets' } },
    htmlUrl: `https://github.com/acme/widgets/pull/${number}`,
    updatedAt: new Date(Date.UTC(2025, 0, 1, 0, 0, number)).toISOString(),
    mergedAt: null,
    ...extra,
  });

const pulls = (from, count) =>
  Array.from({ length: count }, (_, i) => pull(from + i));

// A fake of the REST list of GitHub, paged by `per_page`, and of its GraphQL
// endpoint. `options.graphql` answers the GraphQL calls, `options.rest`
// answers the list calls. `calls` records every request.
const fakeHost = (all, options = {}) => {
  const calls = [];
  const fetch = async (url, init) => {
    const text = `${url}`;
    calls.push({ url: text, init });
    if (text.endsWith('/graphql')) {
      if (options.graphql) return options.graphql(init);
      const numbers = [...init.body.matchAll(/p(\d+):/g)].map((m) => +m[1]);
      const found = {};
      for (const n of numbers) found[`p${n}`] = { mergeable: 'MERGEABLE' };
      return jsonResponse(200, { data: { repository: found } });
    }
    if (options.rest) return options.rest(url, init);
    const page = Number(new URL(text).searchParams.get('page') || 1);
    const size = Number(new URL(text).searchParams.get('per_page'));
    const slice = all.slice((page - 1) * size, page * size);
    const more = page * size < all.length;
    const next = new URL(text);
    next.searchParams.set('page', `${page + 1}`);
    const headers = more ? { link: `<${next}>; rel="next"` } : {};
    return jsonResponse(200, slice, headers);
  };
  return { fetch, calls };
};

const restCalls = (calls) =>
  calls.filter((call) => !call.url.endsWith('/graphql'));

const graphCalls = (calls) =>
  calls.filter((call) => call.url.endsWith('/graphql'));

module.exports = { snake, pull, pulls, fakeHost, restCalls, graphCalls };
