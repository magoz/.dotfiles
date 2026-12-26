---
name: proto
description: Publish design iterations (mockups, prototypes, design options, UI variants) to the owner's canvas at proto.o-o.co through its MCP server, where every version is kept and shown on desktop and phone side by side. Use when asked to design, mock up, prototype or show options for a screen or component, or to revise one named by its label (B, K6). For documents and explainers use aha.
---

Read `~/dev/repos/proto/SKILL.md` for the workflow before using Proto. The application source lives
in that repository, not in dotfiles. Use the `proto` MCP server; the `proto` command is the fallback,
run from the pages' own directory, never from the repository.

Boards are private: only the owner's paired browsers open them. A published version can never be
changed or removed, so look at a page before publishing it, and never publish a test. If the server
is not connected and the command or `~/.config/proto/token` is missing, say so; do not install an npm
package named `proto`.
