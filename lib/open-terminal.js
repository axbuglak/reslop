'use strict';

const { spawnCmd } = require('./common/process.js');

// `reslop open` is for programs that run without a terminal, such as the
// command of the Claude Code plugin. It cannot show reslop there, so it opens
// reslop somewhere else: a tmux pane, then a macOS Terminal window, and
// otherwise it prints the line to type.

const PROGRAM = 'reslop';

const PLAIN_WORD = /^[\w./:@%+=-]+$/;

const QUOTE = '\u0027';
const QUOTE_ESCAPED = `${QUOTE}\\${QUOTE}${QUOTE}`;

const quoteWord = (word) => {
  const text = `${word}`;
  if (PLAIN_WORD.test(text)) return text;
  return `${QUOTE}${text.replaceAll(QUOTE, QUOTE_ESCAPED)}${QUOTE}`;
};

// The shell line that starts reslop; the words are quoted, never joined raw
const reslopLine = (args) =>
  [PROGRAM, ...args.map((arg) => quoteWord(arg))].join(' ');

const APPLE_SCRIPT = [
  'on run argv',
  'tell application "Terminal"',
  'activate',
  'do script (item 1 of argv)',
  'end tell',
  'end run',
];

const tmuxCommand = (cwd, args) => ({
  where: 'tmux',
  cmd: 'tmux',
  args: ['split-window', '-h', '-c', cwd, reslopLine(args)],
});

// The script gets the line as an argument, so that AppleScript needs no
// escaping of a path or a name
const macCommand = (cwd, args) => {
  const line = `cd ${quoteWord(cwd)} && ${reslopLine(args)}`;
  const scripts = APPLE_SCRIPT.flatMap((text) => ['-e', text]);
  return { where: 'macos', cmd: 'osascript', args: [...scripts, line] };
};

// What to run for the environment: `{ where, cmd, args }`, or, when nothing
// can open a window, `{ where: 'print', line }`
const chooseTerminal = (options) => {
  const { cwd, args = [], env = process.env } = options;
  const platform = options.platform ?? process.platform;
  if (env.TMUX) return tmuxCommand(cwd, args);
  if (platform === 'darwin') return macCommand(cwd, args);
  return { where: 'print', line: `! ${[PROGRAM, ...args].join(' ')}` };
};

const runChild = (spawn, choice) =>
  new Promise((resolve) => {
    const options = { stdio: 'ignore', windowsHide: true };
    try {
      const child = spawn(choice.cmd, choice.args, options);
      child.once('error', (error) => resolve({ error }));
      child.once('close', (code) => resolve({ code }));
    } catch (error) {
      resolve({ error });
    }
  });

const describeFailure = (choice, outcome) => {
  if (outcome.error) return `${choice.cmd} failed: ${outcome.error.message}`;
  if (outcome.code) return `${choice.cmd} exited with code ${outcome.code}`;
  return '';
};

// Opens reslop. `options`: `cwd`, `args` (what reslop is given), `env`,
// `platform` and `spawn`, which tests replace. Returns `{ where, message,
// error }`; it never throws. When the window cannot be opened it falls back
// to the line to type.
const openReslop = async (options) => {
  const choice = chooseTerminal(options);
  if (choice.where === 'print') return { where: 'print', message: choice.line };
  const spawn = options.spawn ?? spawnCmd;
  const outcome = await runChild(spawn, choice);
  const error = describeFailure(choice, outcome);
  if (error) {
    const line = chooseTerminal({ ...options, env: {}, platform: 'linux' });
    return { where: 'print', message: line.line, error };
  }
  return { where: choice.where, message: `opened reslop in ${choice.where}` };
};

module.exports = { chooseTerminal, openReslop, quoteWord };
