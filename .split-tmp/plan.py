import sys
sys.path.insert(0, '/Users/axbuglak/Desktop/reslop/.split-tmp')
from split import *

CFG = {
    'CHANGELOG.md': ([
        (r'tree-sitter|highlight\.nvim|nvim -u NONE -l', 5),
        (r'diagnos|●|cpplint|headless `nvim` with|language servers', 6),
        (r'general\.icons|[Nn]erd|emoji|icon set', 4),
        (r'black theme|pure black page|blocks of the black', 1),
        (r'Cursor-aware|nvim -d|Edit a copy|Open `e` on the exact', 3),
    ], 2),
    'README.md': ([
        (r'general\.icons', 4),
        (r'highlight\.nvim', 5),
        (r'diagnostics\.enabled', 6),
        (r'general\.theme|black', 1),
        (r'`e` in every|When reslop may not write|Set `editor`|nvim -d|`-R`', 3),
    ], 2),
    'lib/session/lifecycle.js': ([
        (r'setIconMode', 4),
        (r'nvimSyntax', 5),
        (r'diagnosticsOn', 6),
    ], 2),
    'lib/session/prefs.js': ([
        (r'icons', 4),
        (r'nvimSyntax', 5),
        (r'diagnostics', 6),
    ], 2),
    'lib/session/settings.js': ([
        (r'general\.icons', 4),
        (r'highlight\.nvim', 5),
        (r'diagnostics\.enabled', 6),
    ], 2),
    'lib/session/session.js': ([
        (r'diagnos|Diagnostics', 6),
        (r'captures|Syntax|syntax|no nvim unless', 5),
    ], 5),
    'lib/session/view.js': ([
        (r'syntax\.mark', 5),
        (r'diagnostics\.mark', 6),
    ], 2),
    'lib/render/status.js': ([
        (r'diagnos|note|msg|isError|msgFg', 6),
    ], 2),
    'lib/render/diff.js': ([
        (r'paintDiagMark|flagged', 6),
        (r'cutTokens|tokens|let tokens', 5),
    ], 2),
}

if __name__ == '__main__':
    for p, (rules, default) in CFG.items():
        show(p, rules, default)
