'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { setImmediate: tick } = require('node:timers/promises');
const assert = require('node:assert/strict');

const {
  diagnose,
  forgetDiagnostics,
  nvimArgs,
  linterOf,
} = require('../../lib/diagnostics/runner.js');
const { tempDir } = require('../helpers.js');

const RM = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };
const SCRIPT = path.resolve(__dirname, '../../lib/diagnostics/diagnostics.lua');
const WIN = process.platform === 'win32';

const settle = () => tick();

const item = (extra) => ({
  lnum: 0,
  col: 0,
  severity: 1,
  message: 'bad',
  source: 'tool',
  ...extra,
});

const nvimOut = (...items) => ({
  status: 0,
  stdout: `${JSON.stringify(items)}\n`,
  stderr: '',
  error: null,
});

const failed = (extra) => ({
  status: 1,
  stdout: '',
  stderr: 'E492: secret internal detail',
  error: null,
  ...extra,
});

// A repository folder, and a folder of Mason with a fake cpplint in it
const setup = (t, tools = []) => {
  const root = tempDir('reslop-diag-root-');
  const bin = tempDir('reslop-diag-bin-');
  t.after(() => {
    forgetDiagnostics();
    fs.rmSync(root, RM);
    fs.rmSync(bin, RM);
  });
  forgetDiagnostics();
  for (const name of tools) {
    const file = path.join(bin, WIN ? `${name}.cmd` : name);
    fs.writeFileSync(file, '');
    fs.chmodSync(file, 0o755);
  }
  const found = { nvim: path.join(bin, 'fake-nvim'), masonBin: bin };
  const paths = async () => found;
  const write = (rel, text = 'x = 1\n') => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  };
  return { root, bin, found, paths, write };
};

const fakeRun = (answer) => {
  const calls = [];
  const run = async (cmd, args, options) => {
    calls.push({ cmd, args, options });
    return answer(cmd, args, options, calls.length);
  };
  return { run, calls };
};

test('nvimArgs is a list with no write, no swap and no shada', () => {
  const file = path.join('some dir', 'ünï code.py');
  const args = nvimArgs(file);
  assert.ok(Array.isArray(args));
  assert.ok(args.includes('--headless'));
  assert.ok(args.includes('-n'));
  assert.ok(args.includes('-m'));
  assert.equal(args[args.indexOf('-i') + 1], 'NONE');
  assert.equal(args.filter((arg) => arg === file).length, 1);
  assert.equal(args[args.indexOf('-S') + 1], SCRIPT);
  assert.ok(!args.includes('-c'));
  assert.ok(!args.includes('-u'));
});

test('the script of nvim never writes the file', () => {
  const lua = fs.readFileSync(SCRIPT, 'utf8');
  const code = lua
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  const writing =
    /vim\.cmd\(\s*['"]\s*(w|wq|wa|wall|x|up|update|saveas|write)\b/;
  assert.doesNotMatch(code, writing);
  assert.doesNotMatch(code, /io\.open|os\.remove|os\.rename|writefile/);
  assert.match(code, /vim\.o\.write = false/);
  assert.match(code, /qa!/);
});

test('linterOf picks a linter by extension or name', () => {
  assert.equal(linterOf('src/a.cpp'), 'cpplint');
  assert.equal(linterOf('src/A.H'), 'cpplint');
  assert.equal(linterOf('x/CMakeLists.txt'), 'cmakelint');
  assert.equal(linterOf('x/cmakelists.TXT'), 'cmakelint');
  assert.equal(linterOf('x/b.cmake'), 'cmakelint');
  assert.equal(linterOf('x/a.py'), null);
  assert.equal(linterOf('x/notes.txt'), null);
  assert.equal(linterOf('x/Makefile'), null);
});

test('no nvim gives null and starts nothing', async (t) => {
  const { root, write } = setup(t);
  write('a.py');
  const { run, calls } = fakeRun(() => nvimOut());
  const found = await diagnose(
    { root, rel: 'a.py' },
    { paths: async () => null, run },
  );
  assert.equal(found, null);
  assert.equal(calls.length, 0);
});

test('missing input or file gives null and starts nothing', async (t) => {
  const { root, paths, write } = setup(t);
  const { run, calls } = fakeRun(() => nvimOut());
  const ask = (input) => diagnose(input, { paths, run });
  assert.equal(await ask({ root, rel: 'none.py' }), null);
  assert.equal(await ask({ root: '', rel: 'a.py' }), null);
  assert.equal(await ask({ root, rel: '' }), null);
  assert.equal(await ask(undefined), null);
  write('dir/a.py');
  assert.equal(await ask({ root, rel: 'dir' }), null);
  assert.equal(calls.length, 0);
});

test('nvim is run with an argument list, never through a shell', async (t) => {
  const { root, paths, found, write } = setup(t);
  const rel = path.join('sp ace', 'ünï; $(touch pwned) `x`.py');
  const file = write(rel);
  const controller = new AbortController();
  const { run, calls } = fakeRun(() => nvimOut());
  const list = await diagnose(
    { root, rel, signal: controller.signal },
    { paths, run },
  );
  assert.deepEqual(list, []);
  assert.equal(calls.length, 1);
  const [{ cmd, args, options }] = calls;
  assert.equal(cmd, found.nvim);
  assert.deepEqual(args, nvimArgs(file));
  assert.equal(args[args.indexOf('-S') + 1], SCRIPT);
  assert.ok(!options.shell);
  assert.equal(options.cwd, root);
  assert.equal(options.timeout, 15000);
  assert.equal(options.maxBuffer, 4 * 1024 * 1024);
  assert.equal(options.signal, controller.signal);
  assert.equal(options.env.RESLOP_DIAG_MS, '8000');
  assert.ok(options.timeout > Number(options.env.RESLOP_DIAG_MS));
  assert.equal(fs.existsSync(path.join(root, 'pwned')), false);
});

test('the diagnostics of nvim come back sorted, 1-based', async (t) => {
  const { root, paths, write } = setup(t);
  write('a.py');
  const { run } = fakeRun(() =>
    nvimOut(
      item({ lnum: 5, col: 1, severity: 2, message: 'later' }),
      item({ lnum: 0, col: 3, severity: 1, message: 'first' }),
    ),
  );
  const list = await diagnose({ root, rel: 'a.py' }, { paths, run });
  assert.deepEqual(list, [
    { line: 1, col: 4, severity: 'error', message: 'first', source: 'tool' },
    { line: 6, col: 2, severity: 'warn', message: 'later', source: 'tool' },
  ]);
});

test('a failed nvim falls back to cpplint by extension', async (t) => {
  const { root, paths, write, bin } = setup(t, ['cpplint']);
  const file = write('src/a.cpp');
  const { run, calls } = fakeRun((cmd, args, options, n) => {
    if (n === 1) return failed();
    return {
      status: 1,
      stdout: '',
      stderr: `${file}:3:  Missing space  [whitespace/comma] [3]\n`,
      error: null,
    };
  });
  const list = await diagnose({ root, rel: 'src/a.cpp' }, { paths, run });
  assert.equal(calls.length, 2);
  assert.equal(path.dirname(calls[1].cmd), bin);
  assert.match(path.basename(calls[1].cmd), /^cpplint/);
  assert.deepEqual(calls[1].args, [file]);
  assert.equal(calls[1].options.shell, WIN);
  assert.equal(calls[1].options.timeout, 15000);
  assert.deepEqual(list, [
    {
      line: 3,
      col: 1,
      severity: 'warn',
      message: 'Missing space [whitespace/comma] [3]',
      source: 'cpplint',
    },
  ]);
});

test('a timed out nvim, or one without JSON, falls back too', async (t) => {
  const { root, paths, write } = setup(t, ['cmakelint']);
  write('CMakeLists.txt');
  const timeout = Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
  const answers = [
    failed({ status: null, error: timeout }),
    { status: 0, stdout: 'no json here', stderr: '', error: null },
  ];
  for (const answer of answers) {
    forgetDiagnostics();
    const lint = {
      status: 0,
      stdout: 'CMakeLists.txt:2: Extra\n',
      error: null,
    };
    const { run, calls } = fakeRun((cmd, args, options, n) =>
      n === 1 ? answer : lint,
    );
    const list = await diagnose(
      { root, rel: 'CMakeLists.txt' },
      { paths, run },
    );
    assert.equal(calls.length, 2);
    assert.deepEqual(
      list.map((entry) => `${entry.line}:${entry.source}`),
      ['2:cmakelint'],
    );
  }
});

test('a failed nvim with no linter for the file gives null', async (t) => {
  const { root, paths, write } = setup(t, ['cpplint']);
  write('a.py');
  const { run, calls } = fakeRun(() => failed());
  assert.equal(await diagnose({ root, rel: 'a.py' }, { paths, run }), null);
  assert.equal(calls.length, 1);
});

test('a failed nvim with the linter not installed gives null', async (t) => {
  const { root, paths, write } = setup(t);
  write('a.cpp');
  const { run, calls } = fakeRun(() => failed());
  assert.equal(await diagnose({ root, rel: 'a.cpp' }, { paths, run }), null);
  assert.equal(calls.length, 1);
});

test('a linter that cannot start gives null', async (t) => {
  const { root, paths, write } = setup(t, ['cpplint']);
  write('a.cpp');
  const { run } = fakeRun((cmd, args, options, n) =>
    n === 1 ? failed() : failed({ error: new Error('ENOENT') }),
  );
  assert.equal(await diagnose({ root, rel: 'a.cpp' }, { paths, run }), null);
});

test('a run or a lookup that throws gives null, not an error', async (t) => {
  const { root, paths, write } = setup(t);
  write('a.py');
  const boom = new Error('/secret/path leaked');
  const run = async () => {
    throw boom;
  };
  assert.equal(await diagnose({ root, rel: 'a.py' }, { paths, run }), null);
  forgetDiagnostics();
  const paths2 = async () => {
    throw boom;
  };
  const { run: ok } = fakeRun(() => nvimOut());
  const input = { root, rel: 'a.py' };
  assert.equal(await diagnose(input, { paths: paths2, run: ok }), null);
});

test('a text goes through a named temp copy that is removed', async (t) => {
  const { root, paths, write } = setup(t);
  const original = write('src/a.py', 'original\n');
  const seen = [];
  const { run, calls } = fakeRun((cmd, args) => {
    const file = args[args.indexOf('-S') - 1];
    seen.push({
      file,
      body: fs.readFileSync(file, 'utf8'),
      mode: fs.statSync(path.dirname(file)).isDirectory(),
    });
    return nvimOut(item());
  });
  const input = { root, rel: path.join('src', 'a.py'), text: 'edited\n' };
  const list = await diagnose(input, { paths, run });
  assert.equal(list.length, 1);
  assert.equal(calls.length, 1);
  const [copy] = seen;
  assert.equal(copy.body, 'edited\n');
  assert.equal(path.basename(copy.file), 'a.py');
  assert.notEqual(copy.file, original);
  assert.ok(path.dirname(copy.file).startsWith(os.tmpdir()) || WIN);
  assert.ok(path.basename(path.dirname(copy.file)).startsWith('reslop-diag-'));
  assert.equal(fs.existsSync(path.dirname(copy.file)), false);
  assert.equal(fs.readFileSync(original, 'utf8'), 'original\n');
});

test('the temp copy of a text is removed when the run fails', async (t) => {
  const { root, paths } = setup(t);
  const dirs = [];
  const { run } = fakeRun((cmd, args) => {
    dirs.push(path.dirname(args[args.indexOf('-S') - 1]));
    throw new Error('boom');
  });
  const input = { root, rel: 'a.py', text: 'x\n' };
  assert.equal(await diagnose(input, { paths, run }), null);
  assert.equal(dirs.length, 1);
  assert.equal(fs.existsSync(dirs[0]), false);
});

test('a text needs no file on disk, a text over 1 MB is skipped', async (t) => {
  const { root, paths } = setup(t);
  const { run, calls } = fakeRun(() => nvimOut());
  const base = { root, rel: 'not-on-disk.py' };
  const small = await diagnose({ ...base, text: 'x' }, { paths, run });
  assert.deepEqual(small, []);
  const big = 'x'.repeat(1024 * 1024 + 1);
  assert.equal(await diagnose({ ...base, text: big }, { paths, run }), null);
  assert.equal(calls.length, 1);
});

test('a file over 1 MB is skipped', async (t) => {
  const { root, paths, write } = setup(t);
  write('big.py', 'x'.repeat(1024 * 1024 + 1));
  const { run, calls } = fakeRun(() => nvimOut());
  assert.equal(await diagnose({ root, rel: 'big.py' }, { paths, run }), null);
  assert.equal(calls.length, 0);
});

test('the cache answers while the time and the size stay', async (t) => {
  const { root, paths, write } = setup(t);
  const file = write('a.py', 'abc\n');
  const { run, calls } = fakeRun(() => nvimOut(item()));
  const input = { root, rel: 'a.py' };
  const first = await diagnose(input, { paths, run });
  const second = await diagnose(input, { paths, run });
  assert.equal(calls.length, 1);
  assert.deepEqual(second, first);
  const stat = fs.statSync(file);
  fs.writeFileSync(file, 'abcd\n');
  fs.utimesSync(file, stat.atime, stat.mtime);
  await diagnose(input, { paths, run });
  assert.equal(calls.length, 2);
  fs.writeFileSync(file, 'wxyz\n');
  const later = new Date(stat.mtimeMs + 60000);
  fs.utimesSync(file, later, later);
  await diagnose(input, { paths, run });
  assert.equal(calls.length, 3);
});

test('the cache keeps a failure until the file changes', async (t) => {
  const { root, paths, write } = setup(t);
  const file = write('a.py', 'abc\n');
  const { run, calls } = fakeRun(() => failed());
  const input = { root, rel: 'a.py' };
  assert.equal(await diagnose(input, { paths, run }), null);
  assert.equal(await diagnose(input, { paths, run }), null);
  assert.equal(calls.length, 1);
  fs.writeFileSync(file, 'longer text\n');
  assert.equal(await diagnose(input, { paths, run }), null);
  assert.equal(calls.length, 2);
});

test('forgetDiagnostics empties the cache', async (t) => {
  const { root, paths, write } = setup(t);
  write('a.py');
  const { run, calls } = fakeRun(() => nvimOut());
  const input = { root, rel: 'a.py' };
  await diagnose(input, { paths, run });
  forgetDiagnostics();
  await diagnose(input, { paths, run });
  assert.equal(calls.length, 2);
});

test('the cache of a text goes by its hash', async (t) => {
  const { root, paths } = setup(t);
  const { run, calls } = fakeRun(() => nvimOut());
  const ask = (text) => diagnose({ root, rel: 'a.py', text }, { paths, run });
  await ask('one');
  await ask('one');
  assert.equal(calls.length, 1);
  await ask('two');
  assert.equal(calls.length, 2);
});

test('an aborted run gives null and is not cached', async (t) => {
  const { root, paths, write } = setup(t);
  write('a.py');
  const abortable = (cmd, args, options) =>
    new Promise((resolve) => {
      const done = () =>
        resolve(failed({ status: null, error: new Error('x') }));
      if (options.signal.aborted) done();
      else options.signal.addEventListener('abort', done);
    });
  const first = fakeRun(abortable);
  const controller = new AbortController();
  const pending = diagnose(
    { root, rel: 'a.py', signal: controller.signal },
    { paths, run: first.run },
  );
  while (!first.calls.length) await settle();
  controller.abort();
  assert.equal(await pending, null);
  const again = fakeRun(() => nvimOut(item()));
  const list = await diagnose({ root, rel: 'a.py' }, { paths, run: again.run });
  assert.equal(again.calls.length, 1);
  assert.equal(list.length, 1);
});

test('a signal aborted while the run succeeds still gives null', async (t) => {
  const { root, paths, write } = setup(t);
  write('a.py');
  const controller = new AbortController();
  const { run } = fakeRun(() => {
    controller.abort();
    return nvimOut(item());
  });
  const input = { root, rel: 'a.py', signal: controller.signal };
  assert.equal(await diagnose(input, { paths, run }), null);
});

test('one run at a time, the newest first, three wait at most', async (t) => {
  const { root, paths } = setup(t);
  const order = [];
  let running = 0;
  let most = 0;
  let release = null;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const { run } = fakeRun(async (cmd, args) => {
    const file = args[args.indexOf('-S') - 1];
    order.push(fs.readFileSync(file, 'utf8'));
    running += 1;
    most = Math.max(most, running);
    if (order.length === 1) await gate;
    await settle();
    running -= 1;
    return nvimOut();
  });
  const ask = (n) =>
    diagnose({ root, rel: 'a.py', text: `req${n}` }, { paths, run });
  const answers = [ask(1)];
  while (!order.length) await settle();
  for (const n of [2, 3, 4, 5, 6]) answers.push(ask(n));
  await settle();
  release();
  const done = await Promise.all(answers);
  assert.deepEqual(order, ['req1', 'req6', 'req5', 'req4']);
  assert.equal(most, 1);
  assert.deepEqual(
    done.map((list) => list === null),
    [false, true, true, false, false, false],
  );
  const again = await ask(2);
  assert.deepEqual(again, []);
  assert.equal(order.at(-1), 'req2');
});
