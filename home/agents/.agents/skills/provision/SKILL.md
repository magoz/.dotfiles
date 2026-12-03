---
name: provision
description: Use the provision CLI to make a checkout or worktree runnable (dependencies, Vercel link, env files, setup commands), clean up a worktree before deleting it (provision retire), manage disposable Neon databases for local checkouts, and prepare provision factory runs that create a project's provider resources. Use when a checkout needs env files or databases, when a repository's package.json has a "provision" key, or when the user mentions provision, factories, sandbox databases, or provisioning a new project.
---

# provision

`provision` has these modes:

- `provision env`: make a checkout runnable.
- `provision retire`: clean up a linked worktree before it is deleted (the reverse of `env`).
- `provision db`: manage disposable Neon database branches for local checkouts.
- `provision factory`: create a project's provider resources and write scoped keys to Vercel.

Run `provision <mode> --help` for every flag. The repository's root `package.json` `provision` key
configures it (`appDir`, `platform`, `env`, `setup`, `teardown`, `factory.steps`).

## What you may run, and what only the human may run

| Command                                                               | Who                              |
| --------------------------------------------------------------------- | -------------------------------- |
| `provision env …`, `provision retire …`, `provision db …`             | you                              |
| `provision contract`                                                  | you                              |
| `provision config list`, `provision config op-token status`           | you                              |
| `provision config dev-token status`                                   | you                              |
| `provision factory …`, `provision config add/verify/op-token set`     | **the human, in their terminal** |
| `provision config dev-token set`, `provision config dev-token remove` | **the human, in their terminal** |

Commands that read a factory's 1Password item need the operator's **provision passphrase**, typed
on the terminal. That passphrase is the human's approval for using admin keys.

When you run one of them, `provision` detects the agent, changes nothing, and exits **4** with one
JSON object on stderr:

```json
{
  "status": "approval_required",
  "reason": "…",
  "hint": "…",
  "next": ["cd /home/acme/src/acme-app && provision factory --domain app.acme.com --dry-run"]
}
```

Give the human the `next` command verbatim, say in one or two sentences what it will do, and wait
for them to paste the output. You may also skip the attempt and write the command yourself.

Agents are also detected for `provision env`, which then never prompts (as with
`--non-interactive`).

## Make a checkout or worktree runnable

```bash
provision env --repo <checkout> --database --non-interactive
```

This installs dependencies, links the Vercel project, pulls Development into `.env.local` and the
`test` environment into `.env.test`, creates two disposable databases (`default` and `test`
leases), and runs `package.json` `provision.setup` (usually migrations). Without `--database` the
env files keep whatever database Vercel provides; prefer `--database` for anything that writes data.

- **Platform**: the summary's `platform:` line says how the app was classified: `vercel`,
  `cloudflare`, or `none`. Vercel evidence (`provision.appDir`/`factory`, `vercel.json`, a Vercel
  link in any checkout) wins over Cloudflare marker files at the app root (`alchemy.run.ts`,
  `wrangler.toml`/`.json`/`.jsonc`); `package.json` `provision.platform` overrides both. A
  `notice:` naming both means the app is mid-migration: ask the human which platform it deploys
  to before suggesting `"platform"`.
- **Cloudflare app**: dependencies, development values (`provision.env`, below), and
  `provision.setup`. No Vercel link or pull, no Neon leases: `--database` is ignored
  (informational line, exit 0) because deployed secrets come from the deploy tooling and
  `provision.setup` creates the local databases. Don't run `vercel env` commands for it.
- **Development values** (`package.json` `"provision": { "env": "op://<vault>/<item>" }`, not for
  Vercel apps): every text or concealed field of that 1Password item whose title is a variable
  name is written into `.env.local` before setup; other keys and comments in the file stay.
  `warning: development values … not pulled` means no 1Password credentials (or 1Password could
  not be read): setup still ran with the repository's fallbacks. Tell the human to run
  `provision config dev-token set` in their terminal; you may run
  `provision config dev-token status`. Never ask for, handle, or set the token yourself.
- **Not a Vercel or Cloudflare app** (warning): Vercel env files and databases are skipped; the
  install (when there is a lockfile), the 1Password values of `provision.env` (when declared), and
  `provision.setup` still run. Expected for libraries and tools;
  for a Vercel app, link it (below) or declare `provision.appDir`.
- **Exit 3** (`{"status":"vercel_link_required",…}` on stderr): the app is not linked and the
  project is ambiguous. Rerun with `--source <already-linked checkout>` or
  `--vercel-project <name>` (a project in the Vercel CLI's current scope, see `vercel switch`);
  ask the human which project if you cannot tell.
- **Setup failed**: env files and databases are kept. Fix the cause, then rerun the same command;
  it resumes. `--skip-setup` skips setup on purpose.
- **Existing env files**: refreshed from Vercel by default. `--env-conflict preserve` keeps them.
- Never print `.env*` files or connection strings; they hold secrets. Check for a key with
  `grep -c '^KEY=' .env.local` instead of reading values.

## Before deleting or moving a worktree

```bash
provision retire --repo "$(realpath <worktree>)" --non-interactive --json
```

It runs `package.json` `provision.teardown`, removes Docker containers and named volumes labelled
`dev.checkout=<worktree path>` (exact match), and releases every `provision db` lease recorded for
the worktree. It never deletes the worktree or its branch. Delete them only when it exits 0 with
`"status": "retired"`, and then right away: a `provision env` in between recreates what was
removed. `docker.status: "unchecked"` (Docker unavailable) still counts as retired; mention it,
since labelled containers may remain.

- **Exit 2** (`"status": "failed"`): keep the worktree. `reason` is a stable code, `error` the
  explanation. `missing` means the worktree is already gone (nothing to do). Other refusals
  (`primary`, `relative`, `not-canonical`, `subdirectory`, `locked`, `lease-records`,
  `lease-config`, …) changed nothing; failures (`teardown-failed`, `docker-failed`,
  `leases-failed`) stopped part way. Fix the cause and rerun: it resumes, even after teardown
  removed `.env.local` (the lease profiles are saved in the Git directory first).
- **`locked`**: `provision env` (or its setup), another `retire`, or a `provision db create` is
  running there; wait and rerun. If nothing is running (a killed run left the lock), tell the human
  the lock directory from `error`; they remove it.
- **Broken teardown** (`teardown-failed` and the human agrees the repository's teardown is at
  fault): rerun with `--skip-teardown`; labelled containers, volumes, and leases are still
  removed.
- **Moving a worktree**: labels and leases are keyed by its path. Run `provision retire` before
  `git worktree move`, then `provision env` at the new path.
- For a Cloudflare app, label every container and named volume the repository's setup creates
  with `dev.checkout=<absolute canonical checkout path>`, or declare `provision.teardown`, so
  `retire` cleans it up.

## Add or change an environment variable

For an app with `provision.env` (not on Vercel), the 1Password item is the source of truth: the
human adds or changes the field (title = variable name, concealed for secrets) in the item
`provision.env` names (in the development vault),
then you rerun `provision env --repo <checkout> --skip-install --skip-setup`. Keys the repository
writes into `.env.local` itself are left alone.

For a Vercel app, Vercel is the source of truth. `provision env` rewrites `.env.local` and `.env.test` from Vercel on
every run, so a value added only to a local file is lost. Add it to the Vercel project, then pull:

```bash
cd <checkout>   # linked to the project (.vercel/project.json)
vercel env add <KEY> development               # local development only
vercel env add <KEY> preview                   # repeat per environment as needed
vercel env add <KEY> test                      # the custom e2e environment (.env.test)
vercel env add <KEY> production --sensitive    # production secrets are Sensitive
provision env --repo <checkout> --skip-install --skip-setup   # refresh the env files
```

Follow the project's convention: pre-production values (Development, Preview, `test`) and
production values are separate, and production secrets are Sensitive. Development cannot hold
Sensitive values.

- **Secrets** (API keys, tokens): don't handle the value. Give the human the `vercel env add`
  command; it prompts for the value. Never pass a secret with `--value` or put it in a file,
  commit, or the chat.
- **Non-secret config** (URLs, feature flags, thresholds): you may run
  `vercel env add <KEY> <environment> --value <value> --yes` yourself.
- **Variables `provision factory` manages** (`DATABASE_URL*`, `SANDBOX_DB_*`, `R2_*`, `QSTASH_*`,
  `RESEND_API_KEY`, `REPORT_RECEIVER_*`, `BETTER_AUTH_SECRET`, `INTEGRATION_CREDENTIAL_ENCRYPTION_KEY`,
  `CRON_SECRET`, `VAPID_*`, `AUTH_EMAIL_FROM`, `AI_PROVIDER_USAGE_ALERT_THRESHOLDS`,
  `ALLOW_E2E_DATABASE_RESET`): don't edit them by hand. Have the human rerun the step, e.g.
  `--only resend --on-existing overwrite` to rotate a key.
- Deployments only see variables added before they were built; redeploy to pick up a change.

## Disposable databases

```bash
provision db status  --worktree <checkout> --lease default --json   # exit 1: no lease
provision db renew   --worktree <checkout> --lease default          # extend TTL (max 7d)
provision db create  --worktree <checkout> --lease default          # create, or reuse a live lease
provision db create  --worktree <checkout> --lease test \
  --env-file .env.test --config-env-file .env.local                 # test lease writes .env.test
provision db release --worktree <checkout> --lease default          # delete branch, drop env keys
provision db release --worktree <checkout> --lease test
provision db list --json
```

`provision retire` releases every lease of a worktree before it is deleted. Branches expire on
their own after their TTL; `provision db gc --dry-run` lists stale ones. A database whose TTL ran
out is gone: rerun `provision env --repo <checkout> --database`, which recreates both leases and
reruns setup.

## Provision a new project (human runs it)

Prerequisites: the GitHub repository exists under the factory's GitHub owner, there is a local
checkout with that `origin` whose `.gitignore` ignores `.vercel` (the `vercel` step writes
`.vercel/project.json` itself and refuses otherwise), and the factory is registered
(`provision config list`).

### First, work out what the repository needs

Don't assume a template: read the code, then compare with Vercel.

1. **Variables the code reads.** Search for config reads (`Config.String('…')`,
   `Config.Redacted('…')`, `process.env.…`), `.env.example`, and any production or setup doc in
   the repo. Note how the docs say each secret is generated (for example `openssl rand -base64 32`).
2. **What Vercel already has** (names only, from the linked checkout):
   `vercel env ls development`, `vercel env ls preview`, `vercel env ls production`,
   `vercel env ls test`. Existing values are reused; never regenerate what exists unless the
   human asks to rotate.
3. **Sort each missing variable:**

   | The code reads…                                                        | Comes from                                                                                                                                                                             |
   | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `DATABASE_URL*` (Neon)                                                 | `neon` step (Production); Preview databases come from Neon's Vercel integration, connected once by the human (the step waits for them to confirm; otherwise relay the `manual:` lines) |
   | `R2_*` (S3-compatible storage)                                         | `r2` step (needs `--domain` for the upload origin)                                                                                                                                     |
   | `QSTASH_*`                                                             | `upstash` step (the human pastes the console's `.env` block)                                                                                                                           |
   | `RESEND_API_KEY`                                                       | `resend` step                                                                                                                                                                          |
   | `AUTH_EMAIL_FROM`                                                      | `--email-from` (domain verified in the factory's Resend)                                                                                                                               |
   | `REPORT_RECEIVER_*`                                                    | `reports` step (factories with a receiver)                                                                                                                                             |
   | a random secret the app generates itself (auth, cron, encryption keys) | `--secret NAME[=FORMAT]`                                                                                                                                                               |
   | a third-party key (AI Gateway, OAuth apps, data APIs)                  | the human, with `vercel env add`                                                                                                                                                       |
   | plain config (URLs, limits, flags)                                     | you, with `vercel env add … --value … --yes`                                                                                                                                           |

   `--secret` formats: `NAME` (32 random bytes, base64), `NAME=base64-<bytes>`,
   `NAME=hex-<bytes>`, `NAME=vapid` (web-push pair: `NAME_PUBLIC_KEY` + `NAME_PRIVATE_KEY`).
   Match the format the code or docs expect (a key decoded as 32 bytes of base64 needs
   `base64-32`).

4. **Pick the steps** with `--only`: `vercel` always, plus the steps whose variables the code reads,
   plus `domain` when the production host is known. Leave out steps the app doesn't use.
5. **Check conflicts** before handing over: a step stops if one Vercel record of its variable spans
   pre-production and production (`… has a record that also targets environments outside …`).
   Tell the human which record to delete or split first.

Then show the human what you found (variables, where each comes from, what already exists) and
the commands, in order:

```bash
# 1. Plan: reads providers, changes nothing
provision factory --checkout <checkout> --domain <production-host> \
  --only vercel,neon,resend,secrets,domain \
  --sender-name <App name> --email-from login@<verified-domain> \
  --secret BETTER_AUTH_SECRET --secret CRON_SECRET=hex-32 --dry-run

# 2. Apply: the same command without --dry-run

# 3. Confirm idempotence: the same command with --on-existing reuse; only "reusing" lines

# 4. Local checkout (you can run this one)
provision env --repo <checkout> --database
```

Keep `--only` and the `--secret` flags identical across the three runs. Afterwards, the
third-party keys and plain settings from step 3 still need `vercel env add`.

Reading the output: each step prints one block. `would …` is a dry-run plan, `exists:` /
`reusing …` means nothing changed, `skipped:` means the factory lacks that provider, and
`manual: …` is a follow-up the human must do by hand. Relay `manual:` lines to the human. A final
`next:` line (only when Development or `test` variables changed) is the local command to run.

QStash credentials are pasted by the human when `provision factory` asks for them (hidden input,
written straight to Vercel). If they skipped it, give them
`provision factory --checkout <checkout> --domain <host> --only upstash --on-existing reuse`.
Never ask the human to paste QStash values, or any other credential, into the chat.

`--on-existing`: `ask` (default, prompts), `reuse` (change nothing that exists), `overwrite`
(rotate keys and regenerate secrets: invalidates sessions and encrypted data; only on the human's
explicit request), `abort`. Data (databases, buckets, teams) is never deleted or replaced.
`--only <steps>` reruns a subset, e.g. `--only reports` after the factory gains a report receiver.

## Never

- Run a passphrase command in a way that gets around the approval: piping input, `script`,
  `expect`, `tmux send-keys`, a pseudo-terminal, or unsetting agent variables such as `AI_AGENT`.
- Ask the human for the passphrase, a 1Password token, or an admin key; set
  `OP_SERVICE_ACCOUNT_TOKEN`; run `op`; or read anything under `~/.config/provision/` (it holds
  tokens, one of them possibly in a plain file).
- Print `.env*` files, connection strings, or keys, or copy them into chat, commits, or logs.
- Pass `--on-existing overwrite` unless the human asked to rotate: it invalidates sessions and
  encrypted data.
- Delete provider resources (Neon projects, R2 buckets, Upstash teams, Vercel projects) to "start
  over"; `provision` reuses what exists.
- Delete a worktree before `provision retire` succeeded for it.
- Edit `~/.config/provision/` or the lease files under `~/.local/state/pi/sandbox-db/` by hand.

## Exit codes

`0` success; `1` negative result (for example no lease) or usage error; `2` failure, explained in
one `provision <mode>: …` line on stderr (`retire --json` also prints its result on stdout); `3`
`env` needs a Vercel link (JSON on stderr); `4` a human must run this command (JSON with `next` on
stderr).
