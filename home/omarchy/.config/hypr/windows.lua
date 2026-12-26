-- Apps that open on fixed workspaces, mirroring AeroSpace on macOS (aerospace.toml on-window-detected).
-- Workspaces 5-7 (Photoshop, Illustrator, After Effects) are Mac-only apps.
o.window("^google-chrome$", { workspace = "1" })        -- Chrome web apps (chrome-*) are not matched
o.window("^com\\.mitchellh\\.ghostty$", { workspace = "2" })
o.window("^org\\.telegram\\.desktop$", { workspace = "8" })
o.window("^[sS]potify$", { workspace = "9" })

-- Omarchy floats 1Password through this tag. Drop the tag to tile it: tile = true loses to the tag's float rule.
o.window("^(1[pP]assword|com\\.onepassword\\.OnePassword)$", { tag = "-floating-window" })

-- Clicking a Telegram notification switches to Telegram. Omarchy turns focus_on_activate off for it
-- because Telegram requests attention (Qt window alert) on every message; instead that is switched off
-- in Telegram: Settings > Notifications > "Draw attention to the window".
o.window("^org\\.telegram\\.desktop$", { focus_on_activate = true })
