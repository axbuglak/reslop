'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const {
  captures,
  forgetCaptures,
  lineTokens,
  tokensOfOutput,
  nvimArgs,
} = require('../../lib/nvim/treesitter.js');
const { findBin } = require('../../lib/common/bin.js');
const { waitUntil } = require('../helpers.js');

beforeEach(() => forgetCaptures());

const FOUND = { nvim: '/fake/nvim', data: '/d', config: '/c', masonBin: '/m' };

const paths = async () => FOUND;

const answer = (lines = [[[0, 5, 'keyword']]]) => ({
  status: 0,
  stdout: JSON.stringify({ lang: 'js', lines }),
  stderr: '',
  error: null,
});

// A `run` that records the calls and answers with `reply(call)`
const fakeRun = (reply = () => answer()) => {
  const calls = [];
  const run = async (cmd, args, options) => {
    const file = args.at(-2);
    const call = { cmd, args, options, file, name: args.at(-1) };
    call.dir = path.dirname(file);
    call.text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    calls.push(call);
    return reply(call);
  };
  return { run, calls };
};

const deps = (run) => ({ paths, run });

test('lineTokens maps byte offsets of ASCII text', () => {
  const tokens = lineTokens('const x', [[0, 5, 'keyword']]);
  assert.deepEqual(tokens, [
    { text: 'const', style: 'keyword' },
    { text: ' x', style: 'plain' },
  ]);
});

test('lineTokens converts bytes to UTF-16 offsets for é and ü', () => {
  // bytes: é 0-2, space 2, = 3, space 4, " 5, ü 6-8, " 8-9
  const line = 'é = "ü"';
  const spans = [
    [0, 2, 'variable.parameter'],
    [5, 9, 'string'],
  ];
  assert.deepEqual(lineTokens(line, spans), [
    { text: 'é', style: 'parameter' },
    { text: ' = ', style: 'plain' },
    { text: '"ü"', style: 'string' },
  ]);
});

test('lineTokens converts bytes for an emoji of two UTF-16 units', () => {
  // bytes: emoji 0-4, space 4, x 5-6
  const tokens = lineTokens('😀 x', [
    [0, 4, 'string'],
    [5, 6, 'keyword'],
  ]);
  assert.deepEqual(tokens, [
    { text: '😀', style: 'string' },
    { text: ' ', style: 'plain' },
    { text: 'x', style: 'keyword' },
  ]);
});

test('lineTokens: the later of overlapping spans wins', () => {
  const tokens = lineTokens('abcdefg', [
    [0, 7, 'string'],
    [2, 4, 'comment'],
  ]);
  assert.deepEqual(tokens, [
    { text: 'ab', style: 'string' },
    { text: 'cd', style: 'comment' },
    { text: 'efg', style: 'string' },
  ]);
});

test('lineTokens ignores unknown captures and keeps the text for null', () => {
  const tokens = lineTokens('abcd', [
    [0, 4, 'string'],
    [0, 2, 'markup.raw.block'],
    [2, 4, 'nonsense'],
  ]);
  assert.deepEqual(tokens, [{ text: 'abcd', style: 'string' }]);
});

test('lineTokens: empty line, no spans and spans past the end', () => {
  assert.deepEqual(lineTokens('', [[0, 3, 'string']]), []);
  assert.deepEqual(lineTokens('ab', []), [{ text: 'ab', style: 'plain' }]);
  assert.deepEqual(lineTokens('ab', [[0, 99, 'string']]), [
    { text: 'ab', style: 'string' },
  ]);
  assert.deepEqual(lineTokens('é', [[0, 99, 'string']]), [
    { text: 'é', style: 'string' },
  ]);
});

test('lineTokens always keeps the whole text of the line', () => {
  const line = 'é😀ü a';
  const spans = [
    [0, 2, 'keyword'],
    [2, 6, 'string'],
    [3, 5, 'comment'],
  ];
  const text = lineTokens(line, spans).map((token) => token.text);
  assert.equal(text.join(''), line);
});

test('tokensOfOutput: one list per line, CRLF and the last newline', () => {
  const stdout = JSON.stringify({ lines: [[[0, 1, 'keyword']], []] });
  const lines = tokensOfOutput('a\r\nb\n', stdout);
  assert.deepEqual(lines, [
    [{ text: 'a', style: 'keyword' }],
    [{ text: 'b', style: 'plain' }],
  ]);
  assert.deepEqual(tokensOfOutput('a\n\n', stdout)[1], []);
  assert.equal(tokensOfOutput('a', '  \n'), null);
});

test('nvimArgs is an array without a shell string', () => {
  const args = nvimArgs('/t/a.js', 'src/a.js');
  assert.ok(Array.isArray(args));
  assert.ok(args.includes('--headless'));
  const user = args.indexOf('-u');
  assert.equal(args[user + 1], 'NONE');
  const script = args[args.indexOf('-l') + 1];
  assert.equal(path.basename(script), 'captures.lua');
  assert.ok(fs.existsSync(script));
  assert.deepEqual(args.slice(-2), ['/t/a.js', 'src/a.js']);
});

test('captures gives the tokens of every line', async () => {
  const { run, calls } = fakeRun(() => answer([[[0, 5, 'keyword']], []]));
  const lines = await captures(
    { text: 'const x\n\n', name: 'src/a.js' },
    deps(run),
  );
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0], [
    { text: 'const', style: 'keyword' },
    { text: ' x', style: 'plain' },
  ]);
  assert.deepEqual(lines[1], []);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, FOUND.nvim);
  assert.ok(Array.isArray(calls[0].args));
  assert.ok(calls[0].options.timeout > 0);
  assert.ok(calls[0].options.maxBuffer > 0);
  assert.equal(calls[0].name, 'src/a.js');
});

test('captures writes a temp file that keeps the extension', async () => {
  const { run, calls } = fakeRun();
  await captures({ text: 'let é = 1;', name: 'deep/dir/x.test.ts' }, deps(run));
  const [call] = calls;
  assert.equal(path.basename(call.file), 'x.test.ts');
  assert.equal(call.text, 'let é = 1;');
  assert.ok(path.basename(call.dir).startsWith('reslop-ts-'));
  assert.equal(path.dirname(call.dir), os.tmpdir());
});

test('captures removes the temp dir after run, failure, throw', async () => {
  const dirs = [];
  const replies = [
    () => answer(),
    () => ({ status: 1, stdout: '', stderr: 'boom', error: null }),
    () => {
      throw new Error('spawn');
    },
  ];
  let step = 0;
  const { run } = fakeRun((call) => {
    dirs.push(call.dir);
    return replies[step++](call);
  });
  for (const text of ['a', 'b', 'c']) {
    await captures({ text, name: 'a.js' }, deps(run));
  }
  assert.equal(dirs.length, 3);
  for (const dir of dirs) assert.equal(fs.existsSync(dir), false);
});

const NULL_CASES = [
  [
    'non-zero status',
    () => ({ status: 1, stdout: '', stderr: '', error: null }),
  ],
  [
    'timeout',
    () => ({
      status: null,
      stdout: '',
      stderr: '',
      error: Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }),
    }),
  ],
  ['spawn error', () => ({ status: null, stdout: '', error: new Error('x') })],
  ['bad JSON', () => ({ status: 0, stdout: '{nope', stderr: '', error: null })],
  ['no output (no parser)', () => ({ status: 0, stdout: '', error: null })],
  [
    'run throws',
    () => {
      throw new Error('boom');
    },
  ],
];

for (const [label, reply] of NULL_CASES) {
  test(`captures is null on ${label} and never throws`, async () => {
    const { run, calls } = fakeRun(reply);
    const result = await captures({ text: 'x = 1', name: 'a.js' }, deps(run));
    assert.equal(result, null);
    assert.equal(calls.length, 1);
    assert.equal(fs.existsSync(calls[0].dir), false);
  });
}

test('captures is null without nvim and does not run anything', async () => {
  const { run, calls } = fakeRun();
  const none = { paths: async () => null, run };
  assert.equal(await captures({ text: 'x', name: 'a.js' }, none), null);
  assert.equal(calls.length, 0);
});

test('captures is null when the paths lookup rejects', async () => {
  const { run } = fakeRun();
  const broken = {
    paths: () => Promise.reject(new Error('no')),
    run,
  };
  assert.equal(await captures({ text: 'x', name: 'a.js' }, broken), null);
});

test('captures is null for empty text, no name, text over 1 MB', async () => {
  const { run, calls } = fakeRun();
  assert.equal(await captures({ text: '', name: 'a.js' }, deps(run)), null);
  assert.equal(await captures({ text: 'x', name: '' }, deps(run)), null);
  assert.equal(await captures({ text: 5, name: 'a.js' }, deps(run)), null);
  const big = 'x'.repeat(1024 * 1024 + 1);
  assert.equal(await captures({ text: big, name: 'a.js' }, deps(run)), null);
  assert.equal(calls.length, 0);
  const edge = 'x'.repeat(1024 * 1024);
  assert.ok(await captures({ text: edge, name: 'a.js' }, deps(run)));
  assert.equal(calls.length, 1);
});

test('captures never throws on a bad input', async () => {
  assert.equal(await captures(undefined), null);
  assert.equal(await captures(null), null);
  assert.equal(await captures({}), null);
});

test('a cache hit skips the run, other text or name does not', async () => {
  const { run, calls } = fakeRun();
  const input = { text: 'a = 1', name: 'a.js' };
  const first = await captures(input, deps(run));
  const second = await captures({ ...input }, deps(run));
  assert.equal(calls.length, 1);
  assert.equal(second, first);
  await captures({ text: 'a = 2', name: 'a.js' }, deps(run));
  await captures({ text: 'a = 1', name: 'b.js' }, deps(run));
  assert.equal(calls.length, 3);
  forgetCaptures();
  await captures(input, deps(run));
  assert.equal(calls.length, 4);
});

test('an answer without parser is cached, a failure is not', async () => {
  const none = fakeRun(() => ({ status: 0, stdout: '', error: null }));
  const input = { text: 'a', name: 'a.zzz' };
  assert.equal(await captures(input, deps(none.run)), null);
  assert.equal(await captures(input, deps(none.run)), null);
  assert.equal(none.calls.length, 1);
  const bad = fakeRun(() => ({ status: 2, stdout: '', error: null }));
  const other = { text: 'b', name: 'a.zzz' };
  await captures(other, deps(bad.run));
  await captures(other, deps(bad.run));
  assert.equal(bad.calls.length, 2);
});

test('the cache keeps 32 entries and drops the oldest', async () => {
  const { run, calls } = fakeRun();
  const input = (i) => ({ text: `x = ${i}`, name: 'a.js' });
  for (let i = 0; i < 33; i++) await captures(input(i), deps(run));
  assert.equal(calls.length, 33);
  await captures(input(32), deps(run));
  assert.equal(calls.length, 33);
  await captures(input(0), deps(run));
  assert.equal(calls.length, 34);
});

test('a cache hit keeps the entry fresh', async () => {
  const { run, calls } = fakeRun();
  const input = (i) => ({ text: `x = ${i}`, name: 'a.js' });
  for (let i = 0; i < 32; i++) await captures(input(i), deps(run));
  await captures(input(0), deps(run));
  await captures(input(32), deps(run));
  assert.equal(calls.length, 33);
  await captures(input(0), deps(run));
  assert.equal(calls.length, 33);
  await captures(input(1), deps(run));
  assert.equal(calls.length, 34);
});

test('at most two nvim processes run at the same time', async () => {
  const gates = [];
  let running = 0;
  let most = 0;
  const run = () =>
    new Promise((resolve) => {
      running += 1;
      most = Math.max(most, running);
      gates.push(() => {
        running -= 1;
        resolve(answer());
      });
    });
  const all = [];
  for (let i = 0; i < 5; i++) {
    all.push(captures({ text: `x = ${i}`, name: 'a.js' }, deps(run)));
  }
  await waitUntil(() => gates.length === 2);
  await new Promise((resolve) => {
    setTimeout(resolve, 40);
  });
  assert.equal(gates.length, 2);
  for (let done = 0; done < 5; done++) {
    await waitUntil(() => gates.length > done);
    gates[done]();
  }
  const results = await Promise.all(all);
  assert.ok(results.every((lines) => Array.isArray(lines)));
  assert.equal(most, 2);
});

test('an aborted signal ends the run without a cache entry', async () => {
  const control = new AbortController();
  const seen = [];
  const run = async (cmd, args, options) => {
    seen.push(options.signal);
    control.abort();
    return {
      status: null,
      stdout: '',
      error: Object.assign(new Error('a'), { code: 'ABORT' }),
    };
  };
  const input = { text: 'x = 1', name: 'a.js', signal: control.signal };
  assert.equal(await captures(input, deps(run)), null);
  assert.equal(seen[0], control.signal);
  const again = fakeRun();
  assert.equal(await captures(input, deps(again.run)), null);
  assert.equal(again.calls.length, 0);
  const fresh = { text: 'x = 1', name: 'a.js' };
  assert.ok(await captures(fresh, deps(again.run)));
  assert.equal(again.calls.length, 1);
});

// nvim bundles the lua parser, a user install may add the others
const luaParserFound = (nvim) => {
  const code =
    'io.stdout:write(#vim.api.nvim_get_runtime_file("parser/lua.*", true))';
  const args = [
    '--headless',
    '-u',
    'NONE',
    '-i',
    'NONE',
    '-c',
    `lua ${code}`,
    '-c',
    'qa!',
  ];
  const done = spawnSync(nvim, args, { encoding: 'utf8', timeout: 10000 });
  return done.status === 0 && Number(done.stdout.trim()) > 0;
};

const NVIM = findBin('nvim');
const LIVE = NVIM && luaParserFound(NVIM);

test(
  'live nvim colours Lua and gives null for an unknown extension',
  { skip: LIVE ? false : 'no nvim with a lua parser' },
  async () => {
    const text = 'local s = "é" -- 😀 ü\nreturn s\n';
    const lines = await captures({ text, name: 'sample.lua' });
    assert.ok(Array.isArray(lines));
    assert.equal(lines.length, 2);
    for (const [i, row] of text.split('\n').slice(0, 2).entries()) {
      assert.equal(lines[i].map((token) => token.text).join(''), row);
    }
    const first = lines[0];
    assert.ok(first.some((t) => t.text === 'local' && t.style === 'keyword'));
    assert.ok(first.some((t) => t.text === '"é"' && t.style === 'string'));
    assert.ok(first.some((t) => t.text === '-- 😀 ü' && t.style === 'comment'));
    assert.ok(
      lines[1].some((t) => t.text === 'return' && t.style === 'control'),
    );
    const unknown = await captures({ text: 'hello', name: 'file.zzzunknown' });
    assert.equal(unknown, null);
  },
);
