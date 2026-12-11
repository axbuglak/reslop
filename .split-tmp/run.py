import sys, os, shutil, subprocess
sys.path.insert(0, '/Users/axbuglak/Desktop/reslop/.split-tmp')
from split import *
from plan import CFG

OVER = {
    'CHANGELOG.md': {1: [5, 5, 5, 5, 5, 6, 6, 6, 6, 6, 4, 4, 4, 4, 4]},
    'README.md': {3: [1, 4, 4, 5, 5, 6, 6]},
    'lib/session/view.js': {7: [2, 2, 5, 6]},
    'lib/render/diff.js': {21: [5, 5, 5, 5, 5]},
}

OWN = {
    1: '''lib/term/ansi.js lib/term/theme-black.json lib/term/theme-dark.json lib/term/theme-light.json
lib/render/tiles.js lib/render/repos.js test/term/theme-black.test.js test/render/theme-black.test.js
test/render/dashboard.test.js''',
    2: '''lib/common/files.js lib/diff/align.js lib/diff/diff.js lib/diff/unit.js lib/input/actions.js
lib/render/frame.js lib/render/primitives.js lib/render/status.json
lib/session/change-actions.js lib/session/commit.js lib/session/dispatch.js lib/session/files-pane.js
lib/session/pointer.js lib/session/prompts.js lib/session/step.js lib/session/unit.js lib/session/vim-keys.js
test/dashboard/watch.test.js test/render/notes.test.js test/session/branches.test.js
test/session/diff-steps.test.js test/session/editors.test.js test/session/feedback.test.js
test/session/files-pane.test.js test/session/vim-keys.test.js test/helpers.js test/session-helpers.js
test/diff/unit-hunks.test.js test/input/actions.test.js test/render/diff-file.test.js
test/session/file-view.test.js''',
    3: '''lib/session/editor-targets.js lib/session/external-editor.js lib/session/pr-conflicts.js
test/session/editor-lines.test.js test/session/editor-targets.test.js test/session/external-editor.test.js''',
    4: '''lib/render/icons.js lib/render/files.js lib/render/dashboard-blocks.js lib/render/icon-table.js
test/render/files.test.js test/render/icons.test.js test/render/icon-table.test.js
test/dashboard/model.test.js test/session/dashboard.test.js test/session/settings-pane.test.js
test/session/settings.test.js''',
    5: '''lib/highlight/highlight.js lib/nvim test/nvim test/highlight/cut-tokens.test.js
test/render/nvim-tokens.test.js test/session/syntax.test.js test/session/settings-nvim.test.js''',
    6: '''lib/diagnostics lib/render/diagnostics.js test/diagnostics test/render/diagnostics.test.js
test/session/settings-diagnostics.test.js''',
}

MSG = {
    1: 'Lift the blocks and add borders in the black theme',
    2: 'Show the whole file in a diff, with a line cursor and hunk navigation',
    3: 'Open the editor at the line under the cursor in every file preview',
    4: 'Add Nerd Font icons from nvim-web-devicons and the icons setting',
    5: 'Colour code with the tree-sitter parsers of nvim',
    6: 'Show diagnostics from the LSPs and linters of nvim',
}

MIXED = list(CFG)
FINAL = {p: open(f'{ROOT}/{p}', encoding='utf8').read() for p in MIXED}
CACHE = {p: ops(p) for p in MIXED}


def fix_view(text, k):
    if k >= 6:
        return text
    marker = "  if (pane === 'diff' && ui.reads.cached(rel) === null) return [];\n"
    assert marker in text
    tail = '  return unitLines(text, group);\n' if k < 5 else '  const rows = ui.syntax.mark(rel, text, unitLines(text, group));\n  return rows;\n'
    if k < 5:
        return text.replace(marker, marker + tail)
    return text.replace(marker + '  const rows = ui.syntax.mark(rel, text, unitLines(text, group));\n', marker + tail)


def state(p, k):
    rules, default = CFG[p]
    text = build(p, rules, default, k, OVER.get(p), CACHE[p])
    if p == 'lib/session/view.js':
        text = fix_view(text, k)
    return text


def sh(*args, check=True):
    r = subprocess.run(args, cwd=ROOT, capture_output=True, text=True)
    if check and r.returncode:
        print(r.stdout, r.stderr)
        raise SystemExit(1)
    return r.stdout


if __name__ == '__main__':
    dry = len(sys.argv) > 1 and sys.argv[1] == 'dry'
    for k in range(1, 7):
        for p in MIXED:
            open(f'{ROOT}/{p}', 'w', encoding='utf8').write(state(p, k))
        if dry:
            os.makedirs(f'{ROOT}/.split-tmp/s{k}', exist_ok=True)
            for p in MIXED:
                d = f'{ROOT}/.split-tmp/s{k}/' + p.replace('/', '__')
                open(d, 'w').write(state(p, k))
            continue
        files = OWN[k].split() + MIXED
        sh('git', 'add', '--', *files)
        sh('git', 'commit', '-q', '-m', MSG[k])
        print('committed', k, MSG[k])
    for p in MIXED:
        open(f'{ROOT}/{p}', 'w', encoding='utf8').write(FINAL[p])
