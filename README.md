# 👁️ reslop

## Review AI-generated code and plan changes

[![ci status](https://github.com/tshemsedinov/reslop/workflows/Testing%20CI/badge.svg)](https://github.com/tshemsedinov/reslop/actions?query=workflow%3A%22Testing+CI%22+branch%3Amain)
[![snyk](https://snyk.io/test/github/tshemsedinov/reslop/badge.svg)](https://snyk.io/test/github/tshemsedinov/reslop)
[![npm version](https://badge.fury.io/js/reslop.svg)](https://badge.fury.io/js/reslop)
[![npm downloads](https://img.shields.io/npm/dt/reslop.svg)](https://www.npmjs.com/package/reslop)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/tshemsedinov/reslop/blob/main/LICENSE)

> Turn generated changes into owned changes

Open a change, leave findings and a backlog, and prepare a repair plan for the agent.

```text
Review → Plan → Repair → Verify
```

- Live dashboard: files and folders, diffs, tasks, branches, commits, run, and npm, updated in real time
- Leave feedback, a project backlog, and in-place code proposals as a repair plan
- Review uncommitted git diffs, a given commit, a GitHub PR, or a GitLab MR
- File-scope review mode: not just diffs, with an editor mode
- Stage, unstage, or revert each contiguous block of diff lines, and discard all uncommitted changes of a file with `D`
- Resolve text conflicts with `s`, then choose `o` (ours), `t` (theirs), or `b` (both); the resolved file is staged
- List the pull and merge requests of the repository, and resolve their merge conflicts block by block in a separate worktree, with a confirmation before the commit and before the push
- Auto-reload local diffs when files change, keeping the current screen
- Import GitHub PR and GitLab MR review comments, and GitHub/GitLab issues, into tasks and the local plan
- Commit list: brief and full, view a commit's diff, commit, update, amend, squash a range, apply a fixup onto its target, edit, fixup, and delete
- Branches: checkout, create, rebase with autoresolved conflicts, delete ranges, pull, and push; git worktrees as tiles above the branches
- npm scripts: run, edit, reorder, clean logs
- Reduced test and lint output for agents: failures and a short summary, not passing noise
- Review, renew, audit and update npm dependencies in `package.json` and the lockfile
- Auto-update reslop patch and minor releases; confirm a new major
- Work with git, npm, and fetch in the background; run tests in the background while you review

## Install

```bash
npm i -g reslop
```

Works on Linux, macOS, and Windows. On Windows use Windows Terminal.
Requires Node.js `>=18.15.0`.

To run the version in a clone of this repository (for a branch that is not published yet), link it as the global `reslop`:

```bash
git clone https://github.com/tshemsedinov/reslop
cd reslop
git checkout feat/settings-nvim-vim
npm install
npm link
reslop -v
```

`npm link` puts `reslop` on your `PATH` and points it at the clone, so a later `git pull` is picked up without a new install. `npm unlink -g reslop` removes it.

## Usage

- `reslop` opens the live dashboard of this repository; press a block key to open its screen
- `reslop folder` shows tiles of the repositories in a folder, each with its git worktrees
- `reslop path/file` shows only that path or file (and starts on the file list)
- `reslop 7ac260c` shows that commit (read-only)
- `reslop https://github.com/metarhia/metacom/pull/555` imports a GitHub/GitLab pull request
- `reslop https://github.com/metarhia/metacom/issues/550` imports a GitHub/GitLab issue
- `reslop https://github.com/metarhia/metacom/issues` imports all issues
- `reslop -r` starts read-only mode
- `reslop t -- <program> [args]` runs one program and prints a reduced report

Prefix each program in an npm script with `reslop t --`. Keep `&&` between those wraps, so each program is captured on its own and a failing step does not start the next one:

```json
"lint": "reslop t -- eslint . && reslop t -- prettier -c \"**/*.js\"",
"test": "reslop t -- npm run -s lint && reslop t -- node --test"
```

The report is Markdown: failures, diagnostics, and a short summary. Passing results are omitted and similar problems are grouped. The reduced report is saved as `.log/<name>.log` and the raw output as `.log/<name>.raw`. The report names the raw file for an agent to read when a detail is missing. Set `RESLOP_OUTPUT=raw` to pass the command through unchanged. The review screen runs scripts in raw mode and applies its own filter once.

Reviews go in `.plan/YYYY-MM-DD-NN.md` with frontmatter `status`:

- `editing`: writing the review in reslop; AI works through the checkboxes
- `partial`: AI started; some items remain
- `done`: all items marked `[x]`; adding an issue in reslop sets it back to `editing`

Any Markdown file in `.plan/` or `specs/` opens as a plan, and reslop changes only the lines it edits. A task is a checkbox under a section heading; a one-line task is complete, and a few optional fields make it something an agent can finish without asking:

```md
## Bug Reports and Fixes

- [ ] B1 high: Released connection can be assigned to two consumers
  - where: `lib/pool.js` acquire:84, release
  - problem: `release()` resolves a waiter before ownership is updated
  - expected: each connection has at most one active owner
  - check:
    - [ ] 100 concurrent acquires never share a connection
    - [ ] `npm t` passes
- [ ] Timeout error message names the pool
```

The title line takes an optional ID (one letter and a number, one commit per ID) and priority (`high`, `low`). The fields are `where`, `problem`, `evidence`, `expected`, `do`, `constraints`, `check`, `related`, and `result`, which the agent writes. On the tasks screen, `Insert` adds a task below, `Tab` and `Shift+Tab` open the fields of one task or all of them, `Tab` while editing completes a field name, `Space` ticks a task or a check, `Enter` on `where` opens the file, `s` adds or jumps to a section, `#` numbers open tasks, and `e` edits the file as Markdown.

## Changes in a diff

In a diff, `←` and `→` (`h` and `l` in the vim keymap) step through the changes one by one. For the change you are on, `a` stages it, `u` unstages it and `delete` discards it (the block goes back to the index, or the file is removed if it was new). After each of them the cursor moves on to the next change instead of staying behind. A change that is already staged cannot be staged again, and one that is not staged cannot be unstaged; those buttons are dimmed in the footer and in the right-click menu.

`D` discards all uncommitted changes of the file, staged and not staged: a tracked file goes back to `HEAD`, an untracked file is deleted, and a deleted file is restored. reslop first asks `discard all changes in <file>?` and does nothing until you answer `y`. `D` works on the files screen, in a diff and in the file view, and the next file is selected afterwards.

None of these write in `-r`, in a commit view or in a pull request or merge request view: the buttons are dimmed and the keys do nothing. `e` opens the change in nvim or vim at its line, see below.

## Pull requests

Press `o` on the dashboard for the list of pull requests (merge requests on GitLab) of the `origin` remote of the repository, or of the first remote when there is no `origin`. The tile asks the host for nothing: the request is made when the screen opens. Each row shows the number, title, author, branches, state, age and whether it conflicts with its base.

- `Enter` opens the row in the pull request view, with its changes and comments; `Esc` goes back to the list
- `tab` goes open, closed and all, `^r` asks the host again, `Esc` leaves the list
- `pr.state`, `pr.limit` and `pr.ttlMinutes` (5 by default) set the filter the list opens on, how many rows it keeps and for how long it is kept on disk; `dashboard.tiles.prs` switches the tile off

The token comes from the environment and is sent only to the host: `GITHUB_TOKEN` or `GH_TOKEN` for GitHub, `GITLAB_TOKEN` or `GL_TOKEN` for GitLab. It is never shown, logged or kept in the cache. The list works without it for a public repository, but GitHub gives the conflict state only through GraphQL, which needs a token: without it the column reads `unknown`.

### Resolving conflicts

`R` on a row, or in the view of an open pull request, merges the base branch into the pull request in a **separate git worktree**, `<git-dir>/reslop/pr-N`, on the branch `reslop/pr-N`. The head and the base are fetched into `refs/reslop/`. Your working tree, your index and your branches are not touched. `R` is dimmed in `-r` and for a pull request that is not open. In the pull request view it is offered unless the pull request is `clean`.

The conflicted files are listed with what is left in each. `Enter` opens a text file with its markers:

| key     | action                                                             |
| ------- | ------------------------------------------------------------------ |
| `1`     | take the PR side of the block                                      |
| `2`     | take the base side of the block                                    |
| `3`     | keep both, the PR first                                            |
| `4`     | keep both, the base first                                          |
| `e`     | open nvim or vim at the marker line (see `editor` in the settings) |
| `n` `p` | next and previous block                                            |
| `Esc`   | back to the list of files                                          |

In the list of files, `1` and `2` take that side of the **whole file**, which is how a binary file, or a file that one side deleted, is resolved; `3` and `4` need a text file. A file is staged as soon as no marker is left in it, also after an edit in nvim. A file that is resolved stays in the list.

After the last conflict `Enter` shows the files the merge changes. reslop asks `commit the merge?` and then `push to <remote>/<branch>?`, and does nothing until you answer `y`. It never uses `--force`, never pushes to the base branch, and never pushes to a fork: the result of a pull request from a fork stays on `reslop/pr-N` for you to use. When the push is not made, the merge stays on `reslop/pr-N` and the worktree and the refs are removed. `Esc` on the list of files drops the merge (it asks first when a file is already resolved); a merge that an earlier run left behind is offered to continue or discard.

`-r` blocks every write of this: the worktree, the merge and the push.

Not done: approving, commenting and merging on the host, a rebase, a force push, pushing to a fork, and hosts other than GitHub and GitLab. A repository with no remote cannot be merged.

## Settings

Press `,` to open the settings page. `Enter` or `Space` changes a value, `Tab` switches where it is written (global or this repo), and `Delete` removes the value at that level so the one below shows through.

Settings live in two files. A value in `.reslop` of the repo wins over the same value in the global file, key by key:

- global: `$XDG_CONFIG_HOME/reslop/settings.json`, `%APPDATA%\reslop\settings.json` on Windows, else `~/.config/reslop/settings.json`; set `RESLOP_CONFIG_DIR` to use another folder
- repo: `.reslop` in the repository root

```json
{
  "general": { "theme": "light" },
  "editor": { "mode": "side-by-side", "lineNumbers": true },
  "dashboard": { "tiles": { "npm": false } }
}
```

`general.theme` is `dark` (the default), `light` or `black`. `black` is dark with a pure black page behind the code and the dashboard. The file header, the footer, the notes and the dashboard tiles are a shade lighter, so that every block can be seen, and each tile has a lighter border; the gutter of a split diff is a lighter line too.

### Editing in nvim or vim

Set `editor` to `nvim`, `vim` or `custom` (with `custom editor command`, for example `code -w`) and `e` opens that program in the same terminal instead of the built-in editor. reslop leaves the screen while the program runs and comes back, with the files and diffs read again, when it exits. The page offers `nvim` and `vim` only when they are on `PATH`. With `built-in`, the default, nothing changes.

- `e` on the files screen, in the file view and in a diff, and `Ctrl+W` on a task's `where`, open the file at `+line`: the cursor row in the file view, the first changed line of the block in a diff. A block that only deletes lines opens at the line where they were, a new file at line 1.
- A change that is staged, a deleted file, and every change when reslop may not write, open the two sides of the hunk in `-d` (read-only), with the cursor on the same line inside that copy, in the new side. A deleted file shows the removed lines at line 1.
- A command is split on spaces, with `'` and `"` for words that hold spaces, and started without a shell. The file and `+line` are appended.
- A program that is not found shows `nvim not found` and the built-in editor opens. A program that exits with an error shows its code.
- When reslop may not write (`-r`, or a commit, pull request or merge request view), the program gets a copy of the file in a temporary folder, with `-R` for nvim and vim, so nothing can reach the real file. On a diff there it opens the two sides of the hunk with `-d`, and the cursor is in the new side. The folder is removed when the program exits.

### Keymaps

`keys.map` is `default` or `vim`. The `vim` keymap adds keys and removes none: the arrows, `p`, `n` and the other keys keep working.

| Key       | Does                                                                                                |
| --------- | --------------------------------------------------------------------------------------------------- |
| `j` `k`   | next and previous row of a list; scroll a diff, a file and a log                                    |
| `h` `l`   | left and right: folders and files, commands and runs, previous and next block, repo tiles           |
| `g g` `G` | top and bottom (`g` waits 0.4 s for the second `g`)                                                 |
| `L`       | what `l` does in the default keymap on the npm and package screens: clean up logs, update to latest |

Text boxes always type letters: the editors, the find and import boxes, the tasks screen and the text rows of the settings page. The footer shows the keys of the active keymap.

In both keymaps `l` no longer changes the theme, and the theme button is gone from the dashboard and the repos screen. Change the theme on the settings page.

### npm checks and updates

`npm audit` and `npm outdated` are slow, so reslop does not run them by default: the dashboard opens at once and the package screen shows what the manifest and lockfile hold. Switch them on in the settings (`npm.audit`, `npm.outdated`), or press `^r` on the package screen to run both once. Each one is independent: with only `npm.audit` on, the outdated report is not asked for.

The reports are kept on disk, one file for each project, in `$XDG_CACHE_HOME/reslop`, `%LOCALAPPDATA%\reslop` on Windows, else `~/.cache/reslop`. A kept report is used while it is younger than `npm.ttlMinutes` (720 by default) and `package.json` and `package-lock.json` have not changed; a report that came from disk is not written back, so it does not live longer than the TTL. `^r` always asks npm. A check that could not run (npm missing, timeout) is not kept. A check that npm answered with an error, such as an offline `npm audit`, is kept as "nothing found" until the TTL ends or the lockfile changes; press `^r` to ask again.

With `update.check` off, reslop makes no request to the npm registry for its own updates.

## Claude Code

`reslop open [-r] [path-or-commit]` opens reslop in another terminal and returns at once. It takes the same `-r` and path or commit as `reslop`. It is what the Claude Code command runs, because a Claude Code command has no terminal of its own and cannot host the reslop screen. It picks the first place that works:

1. Inside tmux (the `TMUX` environment variable is set): a new tmux pane that runs `reslop` in the current folder.
2. On macOS: a new Terminal window that runs `reslop` in the current folder, started with `osascript`. Only Terminal.app is supported, not iTerm2 or others.
3. Otherwise it prints `! reslop` (with the arguments), a line to type at the prompt of Claude Code, where `!` runs it in your own terminal.

If the pane or the window cannot be opened, it prints the `! reslop` line as well. A folder literally named `open` must be written `./open`, or `reslop open` takes it as this command.

The folder `claude-plugin/` of this repository is a Claude Code plugin with one command, `/reslop:diff`. It runs `reslop open` with the arguments you give it, for example `/reslop:diff -r` or `/reslop:diff 7ac260c`. It is not in the npm package, so install it from a clone of the repository:

```sh
git clone https://github.com/tshemsedinov/reslop
cd your-project
claude --plugin-dir /path/to/reslop/claude-plugin
```

Run `/reload-plugins` in a running session to pick up a change. `reslop` itself must be on `PATH`. A marketplace install (`/plugin install reslop@<marketplace>`) is possible if the folder is published as a marketplace, but that is not set up here.

The command is `/reslop:diff`, not `/diff`. The plugin cannot replace the built-in `/diff` of Claude Code. The documentation describes no way for a plugin to take over the name of a built-in command: plugin commands get the plugin name as a prefix, the built-in `/diff` is itself a mod (`cc-plugin-diff`), and a mod that registers a command with a taken name is refused. This is a reading of the documentation; it was not tried in a real Claude Code session. `claude plugin validate ./claude-plugin` passes, and the plugin has not been loaded in a session.

## Future

- Search, blame, and file history in the review
- Security and code-quality audit; propose a repair plan
- Send anonymized code blocks for expert review
- Send questions and the repair plan to experts for approval
- Ask experts
- Apply refactoring skills
- Cherry-pick and interactive rebase
- Merge and rename

## License

Copyright (c) 2026 Timur Shemsedinov and other contributors (see GitHub).
This is [MIT](./LICENSE) licensed software.
