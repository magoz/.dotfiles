-- Keep only your personal keybinding overrides here. Add new bindings or
-- unbind defaults before replacing them.

-- See current bindings and descriptions:
--   omarchy menu keybindings --print

-- To disable every Omarchy default binding, set this in
-- ~/.config/hypr/hyprland.lua before require("default.hypr.omarchy"), then add
-- only the bindings you want below:
--   omarchy_default_bindings = false

-- To disable all preinstalled app/webapp bindings, set:
--   omarchy_preinstalled_bindings = false

-- Add a new binding.
-- o.bind("SUPER + SHIFT + R", "SSH", "alacritty -e ssh your-server")

-- Change an existing binding by unbinding it first, then binding the key again.
-- This example changes SUPER+SPACE from the launcher to the Omarchy root menu.
-- hl.unbind("SUPER + SPACE")
-- o.bind("SUPER + SPACE", "Omarchy menu", "omarchy-menu toggle root")

-- Disable a default binding without replacing it.
-- hl.unbind("SUPER + SHIFT + B")

-- Logitech MX Keys examples:
-- o.bind("SUPER + SHIFT + S", nil, "omarchy-capture-screenshot")
-- o.bind("SUPER + H", nil, "voxtype record toggle")
-- o.bind("SUPER + PERIOD", nil, "omarchy-shell shell toggle omarchy.emojis")

-- Brightness keys also drive LG UltraFine displays (USB HID, no DDC/CI); see brightness-display.
for _, key in ipairs({
  { "XF86MonBrightnessUp", "Brightness up", "+5%" },
  { "XF86MonBrightnessDown", "Brightness down", "5%-" },
  { "SHIFT + XF86MonBrightnessUp", "Brightness maximum", "100%" },
  { "SHIFT + XF86MonBrightnessDown", "Brightness minimum", "1%" },
  { "ALT + XF86MonBrightnessUp", "Brightness up precise", "+1%" },
  { "ALT + XF86MonBrightnessDown", "Brightness down precise", "1%-" },
}) do
  hl.unbind(key[1])
  o.bind(key[1], key[2], "brightness-display " .. key[3], { locked = true, repeating = true })
end

-- macOS-style F14 (down) / F15 (up), as on my ZMK keyboard's controls layer (github.com/magoz/sweep).
-- Bound by keycode: xkb maps F14/F15 to XF86Launch5/6 (evdev KEY_F14=184, KEY_F15=185, +8).
for _, key in ipairs({
  { "code:193", "Brightness up", "+5%" },
  { "code:192", "Brightness down", "5%-" },
  { "SHIFT + code:193", "Brightness maximum", "100%" },
  { "SHIFT + code:192", "Brightness minimum", "1%" },
  { "ALT + code:193", "Brightness up precise", "+1%" },
  { "ALT + code:192", "Brightness down precise", "1%-" },
}) do
  o.bind(key[1], key[2], "brightness-display " .. key[3], { locked = true, repeating = true })
end

-- Hex dictation, Alt+T as on macOS (Option+T). Hyprland's shortcuts portal hands Hex every shortcut
-- unbound; this bind delivers press and release, so Hex's own modes (hold, double-tap to lock) apply.
-- Hex 3.3.0 names the shortcut after its default key (dictation-ALT-space); later builds use plain
-- "dictation". Both are bound so a self-update doesn't silently drop the key; the one Hex lacks does nothing.
for _, name in ipairs({ "anomaly.hex:dictation", "anomaly.hex:dictation-ALT-space" }) do
  o.bind("ALT + T", "Dictation (Hex)", hl.dsp.global(name))
end

-- Omarchy's own dictation (Voxtype; 4.5 binds Alt+Space and hold Right Alt) is unused: Hex dictates.
hl.unbind("ALT + SPACE")
hl.unbind("ALT + Alt_R")

-- Emoji picker on Ctrl+Space: Vicinae's emoji search (keeps recent emojis first). Replaces Omarchy's
-- input-method passthrough on that key (no input method here); Neovim's <C-space> no longer reaches it.
hl.unbind("CTRL + SPACE")
o.bind("CTRL + SPACE", "Emoji picker (Vicinae)", "vicinae deeplink vicinae://launch/core/search-emojis")

-- Workspaces stay tiled: no layout cycling (tiling/scrolling/floating, Omarchy 4.5).
hl.unbind("SUPER + L")
hl.unbind("SUPER + ALT + L")

-- No window grouping (tabbed groups): Super+G only ever grouped a window by accident.
hl.unbind("SUPER + G")

-- Clipboard history (Vicinae).
o.bind("CTRL + ALT + V", "Clipboard history (Vicinae)", "vicinae deeplink vicinae://launch/clipboard/history")

-- Leader menu (wlr-which-key), like Leader Key on macOS; config in ~/.config/wlr-which-key/config.yaml.
o.bind("ALT + SPACE", "Leader menu", "wlr-which-key")
o.bind("SUPER + SHIFT + K", "Leader menu", "wlr-which-key")

-- Calendar is Google Calendar, not Omarchy's HEY default.
hl.unbind("SUPER + SHIFT + C")
o.bind("SUPER + SHIFT + C", "Calendar", { webapp = "https://calendar.google.com/" })

-- Obsidian is not installed (omarchy/install drops it).
hl.unbind("SUPER + SHIFT + O")

-- The bar clock is the agenda module (bar/modules/agenda.qml), not omarchy.clock.
hl.unbind("SUPER + CTRL + ALT + D")
o.bind("SUPER + CTRL + ALT + D", "Calendar", "omarchy-shell agenda toggle")

-- Vicinae as the launcher, like Raycast on macOS (it learns from launches; Omarchy's menu doesn't).
-- The Omarchy menu stays on the bar's menu button; every other SUPER+SPACE combo is an Omarchy default.
hl.unbind("SUPER + SPACE")
o.bind("SUPER + SPACE", "Launcher (Vicinae)", "vicinae toggle")
