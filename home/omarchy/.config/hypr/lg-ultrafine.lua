-- LG UltraFine 5K is tiled: two outputs, and only the left tile offers 4K. Which DP name
-- each tile gets can swap, so find the left one by its modes. Does nothing without an LG.
-- Loaded after hypr.monitors (its rules win) and before hypr.projector.
local function lg_tiles()
  local left, right
  local handle = io.popen("grep -l 'LG UltraFine' /sys/class/drm/card*-DP-*/edid 2>/dev/null")
  if not handle then return end
  for path in handle:lines() do
    local name = path:match("card%d+%-(DP%-%d+)/edid$")
    local file = io.open((path:gsub("edid$", "modes")))
    local modes = file and file:read("*a") or ""
    if file then file:close() end
    if modes:find("3840x2160", 1, true) then left = name else right = name end
  end
  handle:close()
  return left, right
end

local lg_left, lg_right = lg_tiles()

if lg_left then
  if os.getenv("LG5K_TILED") == "1" then
    -- Patched aquamarine joins both tiles into one output: native 5K.
    hl.monitor({ output = lg_left, mode = "5120x2880@60", position = "0x0", scale = 2 })
  else
    -- Stock aquamarine: the panel's 4K single-stream mode, same 2560x1440 workspace.
    hl.monitor({ output = lg_left, mode = "3840x2160@60", position = "0x0", scale = 1.5 })
  end
  if lg_right then hl.monitor({ output = lg_right, disabled = true }) end
end

-- Plugged in later, or under other names: reload to detect the tiles again.
hl.on("monitor.added", function(monitor)
  if (monitor.description or ""):find("LG UltraFine", 1, true) and monitor.name ~= lg_left then
    hl.exec_cmd("sleep 2; hyprctl reload")
  end
end)
