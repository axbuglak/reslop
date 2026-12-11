-- Runs inside a headless nvim with the config of the user, sourced with -S
-- after nvim loaded the file (`nvim -n -m -i NONE file -S this`).
-- Waits until the language servers and linters of the config have reported
-- and writes the diagnostics of the buffer as one JSON line:
-- [{ lnum, col, end_lnum, end_col, severity, message, source }], 0-based.
local uv = vim.uv or vim.loop
local budget = tonumber(os.getenv('RESLOP_DIAG_MS')) or 6000
local attach_ms = 2500
local quiet_ms = 500
local first_ms = 3000
local nudge_ms = 700
local stop_ms = 1500
-- `-m` turns writing off; the config of the user runs after it and must not
-- turn on anything that writes next to the file
pcall(function()
  vim.o.write = false
  vim.o.updatecount = 0
  vim.o.backup = false
  vim.o.writebackup = false
  vim.o.undofile = false
end)
local buf = vim.api.nvim_get_current_buf()
local lines = vim.api.nvim_buf_line_count(buf)
local started = uv.hrtime()
local events, last = 0, 0

local function now() return (uv.hrtime() - started) / 1e6 end

local function pause(ms, done) vim.wait(ms, done or function() return false end, 20) end

local function source_of(item)
  if item.source then return item.source end
  local info = vim.diagnostic.get_namespace(item.namespace)
  return info and info.name or ''
end

local function report()
  local found = {}
  for _, item in ipairs(vim.diagnostic.get(buf)) do
    -- the line the nudge below adds is not the file
    if item.lnum < lines then
      found[#found + 1] = {
        lnum = item.lnum,
        col = item.col,
        end_lnum = item.end_lnum,
        end_col = item.end_col,
        severity = item.severity,
        message = item.message,
        source = source_of(item),
      }
    end
  end
  io.stdout:write(vim.json.encode(found), '\n')
end

vim.api.nvim_create_autocmd('DiagnosticChanged', {
  buffer = buf,
  callback = function()
    events = events + 1
    last = now()
  end,
})

local function wait_for_reports()
  -- Plugins load lazily: let them enable their servers, then run the
  -- filetype autocmds again so that the servers attach to this buffer
  pause(300)
  vim.cmd('silent! doautocmd FileType')
  local lint = package.loaded.lint or select(2, pcall(require, 'lint'))
  if type(lint) == 'table' and lint.try_lint then pcall(lint.try_lint) end

  -- A server that attaches later is waited for while attaching goes on
  local count, changed = 0, now()
  pause(attach_ms, function()
    local clients = vim.lsp.get_clients({ bufnr = buf })
    if #clients ~= count then count, changed = #clients, now() end
    for _, client in ipairs(clients) do
      if not client.initialized then changed = now() end
    end
    return count > 0 and now() - changed > quiet_ms
  end)

  -- Some servers report only after a change, and only when they are ready:
  -- add an empty line at the end every nudge_ms until the first report, then
  -- wait until the reports stop
  vim.bo[buf].readonly = false
  vim.bo[buf].modifiable = true
  local nudged, added = -nudge_ms, 0
  local touched = now()
  pause(math.max(budget - touched, 0), function()
    if events > 0 then return now() - last > quiet_ms end
    if now() - nudged > nudge_ms then
      nudged = now()
      vim.api.nvim_buf_set_lines(buf, lines + added, lines + added, false, { '' })
      added = added + 1
    end
    return now() - touched > first_ms
  end)
end

-- Servers asked to stop quit with their helpers; a forced exit leaves those
local function stop_servers()
  for _, client in ipairs(vim.lsp.get_clients()) do client:stop() end
  pause(stop_ms, function() return #vim.lsp.get_clients() == 0 end)
end

-- Whatever fails, the process must end
pcall(wait_for_reports)
pcall(report)
pcall(stop_servers)
vim.cmd('qa!')
