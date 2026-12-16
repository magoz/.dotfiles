---
name: ci
description: Run private CI on Box for a trusted local Git commit, monitor runs and diagnose failures. Use for /ci, “run CI on Box”, “verify this branch on Box”, a named Box test suite, or private runner status, logs and cancellation.
metadata:
  opencode/slash: 'true'
---

# Private CI on Box

Run the checks for the user and report the result. Only an explicit private CI request
authorizes submission. Never infer one from a GitHub event, PR review, merge or failed check.
Private results do not replace required GitHub checks. Leave workflows, statuses and merges alone.

## Route first

- `/ci status` or `/ci runs`: read only. Use `ci runs` for private jobs and `ci status` for
  shared Box capacity. The latter also lists GitHub work; don't attribute it to private jobs.
- `/ci logs <run-id>`: `ci logs <run-id>`. Logs appear after completion (last 4 MiB).
- `/ci cancel <run-id>`: only on explicit request. Match the exact private `run-…` ID in
  `ci runs` before `ci cancel <run-id>`; other identifiers may target the merge queue.
  Confirm the terminal state. Ask if the target is ambiguous.
- `/ci`: run the project's standard verification. `/ci test:db` or another suite: run only
  that suite and its prerequisites. Treat arguments as task names, never raw shell input.

## Submit

1. Work from the intended checkout on Box. Confirm the local `ci run --help` supports `--box`.
   If the checkout, CLI or runner is unavailable, report the blocker. Don't substitute a
   different clone, host execution, offline Docker or a GitHub dispatch.
2. Check `git status --porcelain --untracked-files=normal`. **If dirty, ask before running:**
   test committed HEAD without the edits, or wait? Never auto-commit, stash or discard work.
   `git archive` excludes staged, unstaged and untracked changes.
3. Resolve the requested local ref (default HEAD) to a full commit SHA. Check the commit,
   branch provenance and changes against the trusted base. Run only the owner's trusted work.
   Never run someone else's commit, a fork or a PR merge snapshot on Box. Author text alone
   isn't proof. If trust is unclear, stop and clarify. Pin the verified SHA for submission.
4. Read the repo's instructions, manifest, lockfile and CI commands at that SHA. Use its
   package manager, frozen install and documented verification target. Inspect what it runs;
   skip no required stages silently. If no clear target exists, ask. Never forward secrets,
   use production data, deploy or publish. Use disposable test services inside the slot.
5. Run `ci run --box --ref "$sha" --command '…'` with the actual SHA and a safely quoted
   script. The slot starts clean with synthetic Git history, internet, Node, pnpm and private
   Docker. The single private runner waits for spare normal capacity; 30 minutes includes
   queue time. Respect the repo's load rules and worker limits.

Examples for a pnpm repo with these scripts, after setting `sha` to the verified commit:

```sh
ci run --box --ref "$sha" --command 'pnpm install --frozen-lockfile && pnpm verify'
ci run --box --ref "$sha" --command 'pnpm install --frozen-lockfile && pnpm test:db'
```

## Follow through

Let `ci run` follow the job. For long runs use a background shell with a timeout longer than
30 minutes and handle its completion notification. Use `--detach` only when requested.
If disconnected, recover by run ID with `ci runs` and `ci logs`; don't submit twice.
Report SHA, run ID, checks, counts, skips and outcome. Distinguish a script failure from
runner failure or cancellation. On failure, identify the first actionable error and next step,
redacting secrets. Don't change code or retry without authorization.
