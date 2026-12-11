-- Highlight captures of a file from the tree-sitter parsers of nvim.
-- nvim -l captures.lua <file> [<name>]
-- prints JSON: { lang, lines: [[[startByte, endByte, capture], ...], ...] }
-- Columns are byte offsets in the line, captures are listed from the outer
-- to the inner tree and from the first to the last, the later one wins.

local MAX_LINES = 20000

local SKIP = { spell = true, nospell = true, conceal = true, none = true }

-- Without the config of the user nvim does not know the plugin nvim-treesitter.
-- Its main branch keeps parsers and queries in site/, which nvim uses already,
-- but its filetype names and query predicates come from its plugin scripts.
-- The master branch keeps parsers and queries in its own folder.
local PLUGINS = {
  'lazy/nvim-treesitter',
  'plugged/nvim-treesitter',
  'site/pack/*/*/nvim-treesitter',
}

local SCRIPTS = { 'filetypes', 'query_predicates' }

local function addPlugin(dir)
  local stat = vim.uv or vim.loop
  if stat.fs_stat(dir .. '/queries') then vim.opt.rtp:append(dir) end
  for _, script in ipairs(SCRIPTS) do
    local file = dir .. '/plugin/' .. script .. '.lua'
    if stat.fs_stat(file) then pcall(dofile, file) end
  end
end

local function addPlugins()
  local data = vim.fn.stdpath('data')
  for _, pattern in ipairs(PLUGINS) do
    for _, dir in ipairs(vim.fn.glob(data .. '/' .. pattern, true, true)) do
      addPlugin(dir)
    end
  end
end

-- libuv takes UTF-8 paths on Windows, io.open takes the ANSI code page
local function readText(file)
  local uv = vim.uv or vim.loop
  local fd = uv.fs_open(file, 'r', 438)
  if not fd then return nil end
  local stat = uv.fs_fstat(fd)
  local text = stat and uv.fs_read(fd, stat.size, 0)
  uv.fs_close(fd)
  return text
end

local function splitLines(text)
  local lines = {}
  for line in (text .. '\n'):gmatch('(.-)\n') do
    lines[#lines + 1] = line
  end
  if lines[#lines] == '' then lines[#lines] = nil end
  return lines
end

local function langOf(name, lines)
  local ft = vim.filetype.match({ filename = name, contents = lines })
  if not ft then return nil end
  local lang = vim.treesitter.language.get_lang(ft) or ft
  local ok, found = pcall(vim.treesitter.language.add, lang)
  if not ok or not found then return nil end
  return lang
end

local function addSpan(out, lines, range, name)
  local srow, scol, erow, ecol = range[1], range[2], range[4], range[5]
  for row = srow, math.min(erow, #lines - 1) do
    local from = row == srow and scol or 0
    local to = row == erow and ecol or #lines[row + 1]
    if to > from then
      local list = out[row + 1]
      list[#list + 1] = { from, to, name }
    end
  end
end

local function addTree(out, lines, text, tree, lang)
  local query = vim.treesitter.query.get(lang, 'highlights')
  if not query then return end
  local root = tree:root()
  for id, node, meta in query:iter_captures(root, text) do
    local name = query.captures[id]
    if not SKIP[name] and name:sub(1, 1) ~= '_' then
      local ok, range = pcall(vim.treesitter.get_range, node, text, meta[id])
      if ok then addSpan(out, lines, range, name) end
    end
  end
end

local function capture(file, name)
  local text = readText(file)
  if not text then return nil end
  text = text:gsub('\r\n', '\n')
  local lines = splitLines(text)
  if #lines > MAX_LINES then return nil end
  addPlugins()
  local lang = langOf(name, lines)
  if not lang then return nil end
  local parser = vim.treesitter.get_string_parser(text, lang)
  parser:parse(true)
  local out = {}
  for row = 1, #lines do
    out[row] = {}
  end
  parser:for_each_tree(function(tree, child)
    addTree(out, lines, text, tree, child:lang())
  end)
  return { lang = lang, lines = out }
end

local file = _G.arg[1]
local name = _G.arg[2] or file
local ok, result = pcall(capture, file, name)
if ok and result then io.stdout:write(vim.json.encode(result)) end
