-- Projector mode: while a projector is on, it is the only display.
--
-- When a projector connects, every other connected output is turned off. A config reload
-- keeps whatever is off off (monitors.lua would otherwise turn it back on), but leaves a
-- display you turned back on by hand (the bar's display menu) alone. When the projector
-- goes away, a reload brings back the normal layout from monitors.lua.
--
-- Loaded after hypr.monitors, so its rules win. Lua state is rebuilt on every reload, so
-- the event handlers below never stack up.

-- Matched against the monitor description (`hyprctl monitors all`).
local projector_patterns = { "XGIMI" }

local function is_projector(monitor)
  for _, pattern in ipairs(projector_patterns) do
    if (monitor.description or ""):find(pattern, 1, true) then return true end
  end
  return false
end

-- Connector names (DP-8, HDMI-A-1, ...) with something plugged in, enabled or not.
-- hl.get_monitors() only lists enabled outputs; hyprctl can't be used here (it would
-- query this compositor while it is busy running this config).
local function connected_outputs()
  local outputs = {}
  local handle = io.popen("find /sys/class/drm -maxdepth 1 -name 'card*-*' -printf '%f\\n' 2>/dev/null")
  if not handle then return outputs end
  for entry in handle:lines() do
    local status_file = io.open("/sys/class/drm/" .. entry .. "/status")
    if status_file then
      local status = status_file:read("l")
      status_file:close()
      local name = entry:match("^card%d+%-(.+)$")
      if status == "connected" and name and not name:find("^Writeback") then outputs[#outputs + 1] = name end
    end
  end
  handle:close()
  return outputs
end

local function enabled_monitors()
  local enabled, projector_on = {}, false
  local monitors = hl.get_monitors()
  -- Hyprland returns a plain table. Tools that evaluate this config with a stubbed `hl`
  -- (omarchy-menu-keybindings, Super+K) return a proxy that never ends under ipairs.
  if type(monitors) ~= "table" or getmetatable(monitors) ~= nil then return enabled, false end
  for _, monitor in ipairs(monitors) do
    enabled[monitor.name] = true
    if is_projector(monitor) then projector_on = true end
  end
  return enabled, projector_on
end

local function disable(name)
  hl.monitor({ output = name, disabled = true })
end

-- Reload: hl.get_monitors() still shows the state from before this reload. Whatever was off
-- while projecting stays off; anything that was on (including turned on by hand) keeps its rule.
local enabled, projector_on = enabled_monitors()
if projector_on then
  for _, name in ipairs(connected_outputs()) do
    if not enabled[name] then disable(name) end
  end
end

-- Projector connects (or is turned on): turn everything else off.
hl.on("monitor.added", function(monitor)
  if not is_projector(monitor) then return end
  for _, name in ipairs(connected_outputs()) do
    if name ~= monitor.name then disable(name) end
  end
end)

-- Projector goes away: reload so monitors.lua turns the other displays back on.
hl.on("monitor.removed", function(monitor)
  if is_projector(monitor) then hl.exec_cmd("hyprctl reload") end
end)
