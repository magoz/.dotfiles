# worktree

`worktree` creates one Git worktree through Herdr, provisions it for local
development, and launches a fresh agent in the new Herdr workspace. Pi remains
the default; `--agent opencode` explicitly selects the additive OpenCode assessment.
Existing Pi entry points are unchanged and continue to use Pi.

`worktree checkout` is the Herdr-free, agent-free variant: same fresh base, sibling
path and provisioning, plain `git worktree add`, no workspace or agent. OpenCode's
`dotfiles` worktree strategy uses it (see [Provision-only checkout](#provision-only-checkout-herdr-free)).

## Pi-only quick start

For local work without a GitHub issue:

```text
/worktree Fix the resource-card fallback title
```

Pi infers a branch such as `fix/resource-card-fallback-title`. Use an exact branch
only when needed:

```text
/worktree --branch fix/card-title Fix the resource-card fallback title
```

This creates and provisions a sibling checkout, opens its grouped Herdr
workspace, starts a fresh Pi, submits the task as its first prompt once Pi is
ready, focuses it, and shuts down the source Pi after successful handoff.

### First-use project trust

Every worktree is a new filesystem path, so Pi may pause at `Trust project folder?`
before becoming interactive. This is expected; after trust is approved, Herdr
submits the queued kickoff task.

- `Trust` remembers only that worktree path.
- `Trust parent folder` avoids future prompts but, with sibling worktrees under
  `~/dev/repos`, trusts every repository below that directory.
- Session-only trust applies only to the current Pi process.

The launcher intentionally does not pass `--approve`; project trust remains an
explicit user security decision.

## Requirements

- a running Herdr server with the selected harness integration installed;
- `git`, `bun`, `herdr`, `vercel`, and `provision` (`@magoz/provision`) in `PATH`, plus `pi` (default) or `opencode` for the selected harness;
- a source Git checkout linked to Vercel, or sibling checkouts sharing one Vercel identity (Pi can resolve a missing link before creation);
- ignored `.env.local`, `.env.test`, and `.vercel/` paths in the repository;
- the project-local sandbox database profile expected by `provision env`, or valid global `provision db auth`.

## CLI reference

```sh
worktree create \
  --repo /path/to/source-checkout \
  --branch feat/reporting \
  --prompt "Implement the reporting workflow"
```

### Harness selection and machine-readable results

`--agent pi|opencode` is validated before any Git, Herdr, or provisioning commands.
Omitting it is exactly equivalent to `--agent pi`; existing Pi launch arguments
and the default human-readable success summary remain unchanged.

```sh
worktree create --agent opencode --branch feat/oc-assessment \
  --prompt "Assess the reporting workflow" --json
```

OpenCode starts with `herdr agent start NAME --kind opencode --pane ID --timeout
120000`, without Pi's `-- --name LABEL` arguments. Both harnesses use the same
fetch, Vercel/environment/database provisioning, setup, readiness verification,
and single kickoff path. OpenCode authentication, permissions, and project trust
must already be usable or be resolved interactively; the CLI does not approve or
bypass them.

`--json` emits one success object on stdout, with `source`, `branch`, `base`,
`path`, `workspaceId`, `paneId`, `agentName`, `agentKind`, and `warnings` fields.
Progress, warnings, and provisioning/setup stdout and stderr go to stderr.
Creation/validation failures exit nonzero with stderr diagnostics and no success
object; callers must check the exit status, not just parse stdout. Help/version
are ordinary CLI informational output, not this creation-result interface.
`agentName` is the requested Herdr alias (not an OpenCode session ID); after timeout
recovery the alias may be unavailable, so use `paneId` to address the agent.

OpenCode's `create_worktree` (`dotfiles-tools`) does not use `worktree create`: it goes
through OpenCode's native worktree API, which runs `worktree checkout` (below) via the
`worktrees` strategy, then starts a fresh session there.
**Do not use Pi's `/worktrees` retirement on OpenCode assessment worktrees:** its
agent checks currently see only Pi. Use the additive mixed-agent manager below.

`--repo` defaults to the current directory. When `--base` is omitted, the CLI
fetches **origin's live default-branch tip** before creating anything and passes
that immutable commit SHA to Herdr. It does not trust local `origin/HEAD`,
`origin/main`, `main`, or `HEAD`. Missing/unreachable origin or an invalid remote
HEAD stops creation; there is no stale-local fallback. An existing destination
branch is rejected in this mode rather than silently reusing its old history.

The fetch uses a unique temporary ref, removed afterward, so concurrent fetches
cannot overwrite its base through shared `FETCH_HEAD`. It leaves local branches
and remote-tracking refs alone and works with renamed defaults and narrow fetch
refspecs. Freshness means the tip observed by that successful fetch; later remote
commits do not change the pinned creation base.

Use `--base <branch|tag|commit|revision>` only for an intentional base override.
Explicit bases are validated locally and used **without fetching**, preserving
historical or offline choices. Naming the destination with `--branch` does not
opt out of freshness. In Pi, describe the alternate starting point in the task;
the agent supplies `base` only for that request (or a workflow's freshly verified
immutable SHA), never as a workaround for a failed fetch.

By default, the CLI places the checkout beside the primary repository using
`<repo>-<branch-slug>`, even when invoked from another linked worktree:

```text
~/dev/repos/speldosa-discussion-issue-212
```

It passes this as Herdr's explicit `--path`, which changes only filesystem placement;
Herdr still groups the workspace beneath its repository parent and retains native
list/open/focus/remove behavior. Pass `--path` only to override this convention.

## Pi entry point

The global Pi extension registers:

```text
/worktree <task description>
/worktree <conventional/branch> [kickoff prompt]
/worktree --branch <exact-name> [kickoff prompt]
```

A task-only command is routed through the current agent. It infers a concise
conventional branch and calls `create_worktree`; when the worktree intent or branch
choice is genuinely ambiguous, it asks before creating anything. Running
`/worktree` without arguments opens a task-description input.

The structured `create_worktree` tool is also used by workflow skills. Its branch
field is optional when a kickoff prompt is available. After the CLI verifies the
destination Pi, the extension gracefully shuts down the source Pi. If creation or
provisioning fails, the source stays alive.

Before calling the CLI, `create_worktree` preflights the source app's Vercel
identity through `provision env --check-vercel-link --non-interactive`, which passes
for repos that are not Vercel apps. When a Vercel app's link is missing, the tool returns the app directory and retry arguments to the
current Pi agent **before allocating anything**. The agent investigates and links
an unambiguous existing project/team proactively, then retries the same tool
request. Only uncertain selection or missing authentication/access needs user
input. Remote project discovery is agent-owned, not hard-coded in provisioning;
no new Vercel project or deployment is created during linking.

## Worktree manager

In Pi's interactive TUI, `/worktrees` opens a repository-scoped dashboard that
joins Git checkout state with Herdr workspaces, Pi agents, Vercel environment
health, and the `default`/`test` sandbox database leases. It inspects env-file
existence, ignore status, and permissions without reading or displaying values.

Keybindings:

```text
↑↓/jk  select                     Enter  focus workspace
 a     create through the handoff  o      open/focus in Herdr
 p     start or focus Pi            m      prompt a selected Pi
 n     renew both database leases   v      provision missing environment
 f     fetch and prune origin       d      coordinated retirement
 c     load path into Pi's editor   r      refresh
 q/Esc close
```

Starting or focusing Pi closes the manager after Herdr focuses the destination.
When multiple Pi agents share a workspace, the manager asks which pane to target.
Provisioning delegates to `provision env` in non-interactive, fail-closed mode.

Retirement refuses the current or primary checkout, dirty Git state, and
working, blocked, or unknown Pi agents. It rechecks Git status and both database
lease slots, then runs `provision db release` for each managed lease before Herdr
removes the checkout. Each release deletes the provisioned Neon branch, removes
its leased database URL keys, and removes the local lease record. Cleanup fails
closed if a lease cannot be safely released. Retirement may optionally run safe
`git branch -d`; it never force-removes a checkout or branch.
Because database release and Herdr removal cannot be atomic, a failure reports
all irreversible steps that completed so recovery remains explicit.

## Repository setup

Fresh sandbox leases clone a baseline that lags the checked-out code, so a
repository declares its own bootstrap in its root `package.json`, and every entry
point (Pi, OpenCode, Vltra, the `worktrees` strategy) applies it:

```json
"provision": { "setup": ["pnpm db:migrate", "NODE_ENV=test pnpm db:migrate"] }
```

After full provisioning, `provision env` itself runs these commands; for
repositories without Vercel configuration (install only, or nothing), `worktree` runs
them.

Callers may append more with `--setup`:

```sh
worktree create \
  --branch feat/reporting \
  --setup "pnpm db:seed"
```

The declared setup is read from the pinned base (the code the checkout will contain)
before anything is allocated; a value that is not an array of non-empty strings, or
an unparsable `package.json`, fails preflight, as do the removed `worktree` and
`provisionEnv` keys. No `package.json` or no key means no declared commands. Declaring
setup is not Vercel-configuration evidence (`provision.appDir` is).

After provisioning, declared commands run first, then `--setup` commands, in order,
from the new checkout root through the user's login shell (`$SHELL -lc`). A monorepo
declares root-relative commands (e.g. `pnpm --filter`). Each repository decides which
leases to migrate: `.env.local` (`default`) and `.env.test` (`test`) are separate
databases. Setup failure preserves the checkout (`stage: setup`); nothing rolls back.
The CLI never guesses repository-specific schema or seed operations.

## Lifecycle

In order, `worktree create`:

1. resolves the source Git checkout, requires a new destination branch and fetches/pins origin's current default tip unless `--base` is explicit, resolves the sibling checkout path, and reads (validates) the base's declared `package.json` setup;
2. calls `herdr worktree create --path ...`, which creates both the checkout and its grouped Herdr workspace;
3. resolves the workspace's initial root pane;
4. runs `provision env --database --non-interactive`, failing safely on unexpected existing env files, pulling Development and `test` Vercel variables, removing deployment-only metadata and integration database URLs, and creating independent database leases for both, then the declared setup commands;
5. runs every explicit `--setup` command;
6. starts a fresh selected agent (Pi by default) without a task attached;
7. verifies the agent's kind, alias, destination pane, and explicit interactive readiness;
8. submits the kickoff task as the fresh session's first prompt;
9. focuses the destination workspace.

The CLI never moves or forks the caller's Pi session. A Pi adapter may shut down
the caller only after this command succeeds, leaving one active Pi in the new
worktree.

## Failure and recovery

`provision env` owns rollback of newly pulled `.env.local` and `.env.test` files
and database leases created by that invocation. After Herdr has created the checkout, this CLI preserves the
worktree, branch, and workspace on later failure so the exact state can be
inspected and resumed. It never force-removes a checkout or deletes a branch.

The CLI verifies the selected harness is interactive before submitting the kickoff
through `agent prompt`, avoiding lost terminal input and false launch timeouts
when the agent immediately enters a working state. Only Herdr's structured
startup-timeout error is recoverable, and only after a single pane lookup confirms
the matching kind, exact pane, `interactive_ready: true`, no pending launch, and
an idle or working status. Normal startup also verifies the named alias. Missing
kind/readiness evidence fails closed, including for Pi; older Herdr responses
that only report an idle/working status are no longer enough to recover a timeout.
Blocked startup—such as Pi's trust selector—never receives kickoff terminal input.
There are no launch or prompt retries. A failed prompt acknowledgement can mean the
task was accepted: inspect the preserved destination rather than resubmitting
blindly. A later workspace-focus failure is reported as a warning while the
command still exits successfully, allowing Pi adapters to shut down the source
instead of leaving two active sessions.

## Development

```sh
cd ~/.dotfiles/home/scripts/.local/share/worktree
bun install
bun test
bun run typecheck
```

## Provision-only checkout (Herdr-free)

```sh
worktree checkout --repo /path/to/source --branch feat/x \
  [--base REF] [--path DIR] [--label LABEL] [--ttl 7d] [--setup CMD ...] --json
```

Used by OpenCode's server-side `dotfiles` worktree strategy
(`home/opencode/.config/opencode/plugins/worktrees`), which runs without Herdr or a
pane. In order, it:

1. resolves the source and primary checkout, validates the branch with
   `git check-ref-format --branch`, **always** requires a new branch (even with
   `--base`), pins the base exactly like `create` (fresh origin default tip through a
   unique temporary ref, fail closed; explicit `--base` used without fetching),
   resolves the sibling path `<primary>-<branch-slug>` (or `--path`), refuses an
   existing destination, decides the provisioning plan and reads the base's
   declared setup — all before allocating;
2. runs `git -C <primary> worktree add -b <branch> -- <path> <base>`, then writes the
   ownership marker (below) before provisioning;
3. provisions (rule below);
4. runs the declared setup commands (unless `provision env` already ran them), then
   every `--setup` command, through `$SHELL -lc` in the checkout (see
   [Repository setup](#repository-setup)).

`--json` prints exactly one object on stdout. Success:
`{source, branch, base, path, warnings}`. Failure exits 2 and prints a report with no
free text, stating what exists; the diagnostic goes to stderr:

| `stage` | `checkout` | Meaning |
| --- | --- | --- |
| `preflight` | `none` | nothing allocated (existing branch, invalid name, stale/missing base, occupied path) |
| `create` | `unknown` | `git worktree add` or the ownership marker failed; inspect `path` and the branch |
| `provision` / `setup` | `preserved` | checkout and branch exist at `path`; nothing rolled back |

Progress, warnings, and provisioning/setup output go to stderr. `worktree create`
(the Herdr flow) is unchanged; both commands share the same resolution and
provisioning steps (`src/steps.ts`).

### Provisioning (no-Vercel repos never fail)

Every checkout runs the same
`provision env --repo <path> --source <source> --database --non-interactive --label --ttl`
as `create` (needs `provision` >= 0.6.0). `provision env` decides from local evidence
whether the app is a Vercel app (`provision.appDir`/`factory`, a committed `vercel.json`,
or a Vercel link in any checkout of the repository; see the provision README):

- **Vercel app**: dependency install, Vercel env pull, two sandbox databases, then
  `provision.setup`. Any failure fails (checkout preserved). A Vercel app that is not
  linked anywhere fails in `provision env`; link it, that is a real problem.
- **Anything else** (libraries, tools, `~/.dotfiles`): dependency install when there is
  a lockfile, then `provision.setup`. No env files, no databases (a repo without Vercel
  has no sandbox profile and must not consume the global sandbox). `provision env`
  prints the warnings.

`worktree` keeps no copy of this rule, so `checkout`, `create`, and the `create_worktree`
preflights (`provision env --check-vercel-link`, which passes for non-Vercel repos) agree.

### Ownership marker

Right after `git worktree add` succeeds, `checkout` creates (exclusively, never
overwriting) `dotfiles-worktree` in the new checkout's **private git dir**
(`git rev-parse --absolute-git-dir`, i.e. `<repo>/.git/worktrees/<id>/dotfiles-worktree`):

```json
{"strategy":"dotfiles","branch":"feat/x","createdAt":"2026-10-03T12:00:00.000Z"}
```

It is written before provisioning, so a checkout whose provisioning or setup failed is
still owned and retirable. It is never in the working tree, never tracked, and is
deleted with the git dir by `git worktree remove`. A checkout is owned only when the
marker parses and names its current branch (`src/marker.ts`). Herdr/Pi worktrees and
plain `git worktree add` checkouts have no marker: `retire-checkout` and OpenCode's
`dotfiles` strategy never touch them (see [Unmarked retirement](#unmarked-retirement-herdrpi-made-no-workspace)).

### Herdr-free retirement

```sh
worktree-manage plan-checkout --cwd /canonical/source --path /canonical/target
worktree-manage retire-checkout --cwd /canonical/source --path /canonical/target \
  --confirm /canonical/target --expect-plan TOKEN_FROM_PLAN [--delete-branch]
```

Only for checkouts created by `worktree checkout`: a target without the ownership
marker for its current branch is refused (`Not a worktree checkout (no dotfiles-worktree
ownership marker)`), and one whose git dir is not under `<common>/worktrees/` too, by
`plan-checkout` and by every re-check in `retire-checkout`. Needs no
`HERDR_ENV` and never calls Herdr; `--cwd` is required. Inventory comes from
`git worktree list --porcelain -z` plus `provision db` leases. Same guarantees as the Herdr
path: canonical exact target, primary/current/detached/locked/prunable/dirty refused,
token pins repository, branch, HEAD, lease IDs and the cleanup (below; separate token
domain from Herdr plans), every lease checked before any cleanup, full re-checks before
cleanup and before removal, private receipts. It then runs `git worktree remove`
**without** `--force` (Git also refuses modified or untracked files; ignored files such as
`.env.local` are removed with the checkout). The branch is kept; `--delete-branch` uses
only `git branch -d`.

**Cleanup before removal.** When `provision contract` lists `retire` (provision >= 0.10.0),
the checkout is cleaned up by one `provision retire --repo <canonical path>
--non-interactive --json` (bounded at 10 minutes): the repository's `provision.teardown`,
Docker containers and named volumes labelled `dev.checkout=<path>`, and every recorded lease,
under the checkout lock `provision env` takes. Otherwise each lease is released with
`provision db release`, as before. `plan-checkout` reports which as `cleanup`
(`provision-retire` or `db-release`) and its `releases` list every lease recorded for the
path; Docker resources and teardown are only known once `provision retire` ran. A
`provision contract` that fails or answers unexpectedly refuses (nothing changed).
`provision retire` exiting nonzero (or a result contradicting its exit code) stops the
retirement with the checkout kept: `provision retire failed (<reason>)`, its stable
`reason` (`locked`, `teardown-failed`, …; never its free-text `error`), recorded in the
receipt. Rerunning `provision retire` resumes it; then archive the receipt and plan again.
Docker `unchecked` (Docker unavailable) still retires. The result adds `cleanup`, and with
`provision-retire` the `docker` report:

```json
{"status":"retired","path":"/canonical/target","cleanup":"provision-retire","released":["default","test"],
 "docker":{"status":"checked","containers":["app-pg-1a2b"],"volumes":["app-pg-1a2b"]},"branch":"kept","receipt":"…"}
```

Projects that label per-checkout Docker resources with something other than
`dev.checkout` (o-o's `o-o.test-pg`, yolk's `yolk.test-pg`) are not cleaned up by this; their
callers keep their own backstop until they switch labels.

**No agent checks.** Herdr is not consulted, so the caller (OpenCode, Vltra) must not
retire a checkout that still has working sessions. Herdr-created worktrees carry no
marker and are refused here: retire them with `--unmarked` (below) once their Herdr
workspace is gone, or with `plan`/`retire` and `--workspace` while it is open.

### Unmarked retirement (Herdr/Pi-made, no workspace)

```sh
worktree-manage plan-checkout --unmarked --cwd /canonical/source --path /canonical/target
worktree-manage retire-checkout --unmarked --cwd /canonical/source --path /canonical/target \
  --confirm /canonical/target --expect-plan TOKEN_FROM_PLAN [--delete-branch]
```

Explicit opt-in for linked checkouts **without** the ownership marker: Herdr/Pi worktrees
whose Herdr workspace was closed (plain linked Git worktrees by then), and plain
`git worktree add` checkouts. Vltra uses it for its `pi` worktrees. Everything the
Herdr-free path above checks and does applies unchanged (canonical exact linked checkout
with its git dir under `<common>/worktrees/`, primary/current-or-parent/detached/bare/
locked/prunable/dirty refused, ignored provisioning files not dirt, token pinning
repository, branch, HEAD, leases and cleanup, every lease checked before any cleanup,
cleanup through `provision retire` (or `provision db` releases) before removal, private receipts, `git worktree remove` without `--force`, branch
kept, `--delete-branch` only `git branch -d`), except the marker rule, reversed: a
checkout that **has** a marker for its branch is refused (`retire it without
--unmarked`), so each checkout has one path. Tokens are a separate domain from both
other paths.

Because Herdr made these checkouts, Herdr is asked, read-only (`worktree list --cwd`,
`workspace list`, `pane list`, `agent list`), at every check (plan, before each release,
before removal). Refused when a Herdr workspace holds the target (`open_workspace_id`
or a workspace's `worktree.checkout_path` equal to or inside it: use `--workspace`
instead), or when any pane's or agent's `cwd`/`foreground_cwd` is the target or
inside it (an alias resolving there counts). It **fails closed**: Herdr not running or
not installed, unknown output, or a pane/agent without a directory refuses
(`Herdr unavailable or answered unexpectedly…`). Needs no `HERDR_ENV`.

**No OpenCode session checks**, as above: the caller (Vltra) must not retire a checkout
with working sessions.

## Mixed-agent management (additive)

`worktree-manage` is a headless, JSON-only manager for **both Pi and OpenCode**:

```sh
worktree-manage list --cwd /canonical/source
worktree-manage plan --cwd /canonical/source --path /canonical/target --workspace WORKSPACE_ID
worktree-manage renew --cwd /canonical/source --path /canonical/target --workspace WORKSPACE_ID --ttl 7d
worktree-manage retire --cwd /canonical/source --path /canonical/target --workspace WORKSPACE_ID --confirm /canonical/target --expect-plan TOKEN_FROM_PLAN
```

(`plan-checkout`/`retire-checkout`, with or without `--unmarked`, are the Herdr-free
commands above; `--unmarked` is refused on these. Unlike them, `retire` here still
releases leases with `provision db release`: no teardown and no Docker cleanup.)

Retirement keeps the Git branch by default. Optional `--delete-branch` uses only
`git branch -d`; squash-merged/unmerged branches are retained and reported, never
forced. Required `--expect-plan` pins the confirmed repository, branch, HEAD and
lease IDs. Optional `--expect-releases test,default` additionally checks lease names
(`--expect-releases ''` for none). Run inside the intended Herdr pane; no implicit
current-directory target. Protected/default leases are refused before any release.

The existing **Pi dashboard cannot see OpenCode agents**. Use this manager (or
OpenCode `/worktrees`) for mixed assessment worktrees. Pi defaults/files unchanged.

Inventory uses explicit Herdr `worktree list --cwd`, workspace/agent lists, Git
status, and `provision db` lease records. It never reads environment files or prints
raw command responses/errors. Unknown identities/statuses fail closed. Retirement
requires the canonical exact linked checkout and workspace; primary, detached,
prunable, current/subdirectory, dirty, unavailable and active/blocked/unknown-agent
targets are refused. All agent kinds are considered. Both default/test plus any
extra recorded leases are checked before deletion; live/missing leases are released
through `provision db` before Herdr removes the workspace and checkout. Full checks
repeat before each release and immediately before removal. Commands have bounded
60-second deadlines (`provision retire`: 10 minutes); cancellation waits for descendant SIGKILL cleanup.

Mutation journals live in `~/.local/state/worktree-manager`: private directory,
mode-0600 append-only receipts synced **before** irreversible commands. Completed
receipts are archived as `*.complete.jsonl`, permitting later operations. An active
receipt blocks another mutation of that target. On failure/interruption, inspect
its pending/completed steps and independently reconcile Git, Herdr and `provision db`
state before manually archiving the receipt. **Never blindly retry or delete a
receipt to bypass an unknown outcome.** No automatic rollback or force-reset helper.
Read-only inspection remains available. Prior successful releases cannot be undone.

Checks are snapshots, not cross-system locks: an external actor can change agent,
Git, workspace or lease state in the final command gap. Avoid concurrent changes
to a retirement target. Idle/done agents may be closed by an explicitly confirmed
retirement; the source checkout/workspace remains open. Ignored provisioning files
are not treated as Git dirt. Unknown extra harnesses conservatively block retirement.
