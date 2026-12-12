# CI: verify, the box, the gate, the fast tier

Port o-o's workflows, never copy them blind: they carry o-o's job names, Workers, worker counts and
quarantine. Reference: `$OO/.github/workflows/{verify,fast,ci-isolation,dev-smoke}.yml`,
`$OO/.github/actions/` (`setup`, `machine-cache`, `vitest-cache`, `playwright`, `quarantine`,
`sandbox-image`), `$OO/.github/scripts/`; o-o ADR 0071 (deploy), 0076 (box), 0077 (quarantine);
`$OO/AGENTS.md` NOTES ("Gates", ruleset). `magoz/geoplan-neo` took o-o's CI changes (#724-#738) as
its own PRs in December 2026: a second precedent (`/home/magoz/dev/repos/.review/geoplan-neo-ci/`).

## verify.yml

- Triggers: `pull_request` into `main` (`opened`, `synchronize`, `reopened`, `ready_for_review`),
  `push` to `main`, `workflow_dispatch` with input `runner: [github-hosted, box]`. Every job skips a
  draft (`github.event_name != 'pull_request' || !github.event.pull_request.draft`): Actions
  minutes are metered; drafts run the same commands locally. PRs between work branches run nothing.
- Required aggregates, the ruleset's names: `static` (`format:check`, `check:static` = tsc, lint,
  db:check, docs:check side by side, `test:build`, and `models:check` when the repo has models),
  `test` (unit shards, `db` with the DB and RPC tiers on its own Postgres service, `workers`
  inside workerd, `browser` for extension tests), `e2e` (shards on the prebuilt Worker,
  `test:e2e:provisioned`). Never rename them or add `paths` filters (a PR then waits on a check that
  never reports); no job named `review` (the review commit status).
- e2e shards balanced by measured durations (`e2e/durations.json`, `pnpm test:e2e:durations`;
  `$OO/cli/AGENTS.md` E2E DURATIONS); one Playwright worker per GitHub runner.
- Caches: only `main` pushes save (a PR's entries are its own and evict `main`'s); PRs restore;
  `static` saves the installed tree on `main` pushes.
- Concurrency: per PR ref (cancel superseded), per `main` SHA and per manual run (run to the end);
  in the box layout `verify-box-<PR ref>` (superseded runs cancelled) and `verify-box-<run id>` per
  manual run, as o-o since the two-run trial; the minter, not GitHub, admits two full runs and one
  light run at a time across repos.
- `deploy-production`: `needs: [static, test, e2e]` with an `if` that reads each need's result
  explicitly (o-o #748, `$OO/.github/workflows/verify.yml`):

  ```yaml
  if: >-
    ${{ !cancelled() && needs.static.result == 'success' && needs.test.result == 'success' &&
    needs.e2e.result == 'success' && vars.DEPLOY_PRODUCTION == 'true' &&
    github.event_name == 'push' && github.ref == 'refs/heads/main' }}
  ```

  Never an `if` without a status function: that is an implicit `success()`, which requires every
  job up the needs chain, so jobs a push skips (o-o's `quarantine-plan`, `quarantined-tests` under
  `e2e`) skip the deploy while the three checks are green (move day, run 47634685996). After the
  first deploy, check the job ran rather than skipped. `runs-on: ubuntu-latest` always,
  `environment: production` (URL = the `web` output), concurrency `cloudflare-production` with `queue: max` (keep every waiting deploy; runs
  enter in check-finish order, and `cf:deploy` refuses a `main` that moved on). Credentials per
  step, never per job; checkout action pinned by SHA. Steps: `pnpm cf:deploy --stage production`
  (`OP_SERVICE_ACCOUNT_TOKEN`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`), read the `web`
  output (`alchemy state read <app>/production/output --no-input`), `pnpm cf:smoke --url "$WEB_URL"`.
  An Environment's secrets are invisible to `if`, hence the repository variable.
- Secrets: only the `production` Environment holds `OP_SERVICE_ACCOUNT_TOKEN`; delete any
  repository-level secret of that name (`gh secret delete OP_SERVICE_ACCOUNT_TOKEN`). The
  Environment admits `main` only, no reviewers (merging is the approval).
  `provision factory --only github` creates it with the three secrets (`CLOUDFLARE_API_TOKEN`: the
  factory's shared `ci-deploy`, one token for every project) and the ruleset. Rerunning it with
  `--on-existing overwrite` rewrites the ruleset (strict up-to-date branches, `review` possibly
  dropped): never on a repository whose ruleset differs from the factory's (o-o: not strict, plus
  `review`); replace a secret alone with `gh secret set` (`alchemy.md`, "CI's API token").

- Box jobs on `main` pushes (owner decision 2026-12-07, o-o #779: all test CI on the box): their
  Actions runtime tokens are scoped to `refs/heads/main`, and anything on the box (shared `ci` uid,
  Docker) could plant entries in `main`'s GitHub cache under computable keys. So
  `deploy-production` and any job holding a write token (o-o's `test-history-issues`,
  `issues: write`) run on `ubuntu-latest` always, restore no GitHub cache at all (fresh
  `pnpm install --frozen-lockfile`, setup-node's package-manager cache off too) and read nothing a
  box-held token could write (prata PR #30 review; o-o #779 and geoplan-neo #52 had the same gap).

## The `main` ruleset and review status

- Squash merges via PR only, no bypass; required checks `static`, `test`, `e2e` plus the `review`
  commit status; strict up-to-date when the repo wants it.
- `review` is set after an agent review passes, on the exact reviewed head, once the PR is ready
  and that commit's three checks show success (skipped draft checks count as passing on GitHub):
  `gh api repos/<owner>/<repo>/statuses/<sha> -f state=success -f context=review -f
  description='<reviewers>: passed'`. A new push needs the delta reviewed and the status again.
- The ruleset counts only checks from `pull_request`-event runs: a `workflow_dispatch` run on the PR
  head (e.g. `-f runner=box`) never satisfies it. For a box PR run set `vars.RUNNER=box` and push.
- A PR run `pending` with 0 jobs for > 10 min is a stuck concurrency group: close the PR and open a
  new one on the same head.

## The box (self-hosted, opt-in)

The owner's machine runs ephemeral, isolated runners (labels `self-hosted`, `box`; light runs
`box-light`), configured outside the repo (`/home/magoz/dev/repos/.review/box-ci-runner.md`, the
`infra` skill). Rules (o-o ADR 0076):

- One expression decides the layout: `box` when a manual run's `runner` is `box` or, for a PR or a
  push to `main`, `vars.RUNNER == 'box'` (o-o #779; before it `main` pushes were always `github`);
  anything else (typos included) is `github`. `runs-on`, matrices and `if` repeat the expression
  (they cannot read `env`); steps read `env.CI_LAYOUT`. Jobs holding production or write secrets
  never take it (above).
- The box layout: five big jobs starting together instead of GitHub's 17 small ones; worker counts
  are single matrix values, retuned after hardware changes. The required names still report.
- Two full runs at a time across every repo the box serves (`verify-box` per repo; the machine's
  minter admits two full and one light run across repos). Size workers for two concurrent runs:
  CPU pressure (`/proc/pressure/cpu` `some avg300`) stays under 25% (o-o #780: unit 6 → 4, e2e 5/4
  → 4/3 after 53%; geoplan-neo #53). Unset `RUNNER` before draining the box, or runs wait until
  they time out.
- The minter mints runner tokens through the GitHub App `magoz-box-ci` (own API budget): a repo
  joining the box must be added to the App's installation (owner). Installation tokens are now
  ~520-char JWTs (`ghs_<app>_<jwt>`): never validate them with a fixed length or a
  `ghs_[A-Za-z0-9]{36}`-style pattern, nor store them in fixed-width fields.
- The box keeps caches (git mirror as alternates, `node_modules` snapshots, browsers, Vitest
  transforms keyed by lockfile, configs, Node and checkout path); jobs can poison what later jobs
  read: a poisoned cache can make a check pass, never change what ships, because the deploy builds
  on GitHub's runner from the commit and reads nothing of the box's.
- `ci-isolation.yml` (manual) proves a job cannot reach private addresses or write shared trees;
  rerun after any runner change.
- A failure seen only on the box is checked on `ubuntu-latest` before it is called a bug.

## The merge gate (the track's) and the fast tier

- Gate (`/home/magoz/dev/repos/.review/tm.sh`): one gate at a time; push the exact merge of tip and
  PR head to `gate/pr-<N>` over SSH (older `gh` logins lacked `workflow` scope), dispatch
  `gh workflow run verify.yml --ref gate/pr-<N> -f runner=box`, find the run by its head SHA (never
  "the newest"), run `format:check` + `check:static` locally as an early fail, `gh run watch` with a
  timeout, merge only on `static`, `test`, `e2e` success and an unmoved tip, then check the track's
  tree equals the gated merge's; delete the gate branch. Refuse a merge that changes CI's
  definition unless the review covered it. `--local` (box down) runs the suites locally.
- `fast.yml`: on every PR push (drafts included) while `vars.RUNNER == 'box'`, not for a ready PR
  into `main` or `gate/*`; `format:check`, `check:static`, `test:unit` (changed-import tests first),
  DB, RPC and workerd tiers; no e2e; not required; per-job queues so one fast job of each kind runs
  at a time.

## The box merge queue on `main` (after move day; prata #58-#60, 2026-12-09)

Once the port is live, put the repo on the box's merge queue (`magoz/merge-queue`, `merge-queue`
CLI, loopback :8321; owned by o-o's orchestrator, who adds the repo to its config). It tests the
PR merged with `main`'s tip on `gate/pr-<N>`, sets `review`, squash-merges with `Gate-Run: <run>`:
one full run per merge, no "update branch" rounds, and `review` can't be skipped.

- Repo side, copied from o-o: `verify.yml` dispatchable on `gate/**` with `runner=box`;
  `gate-status.yml` + `.github/scripts/gate-status.sh` (commit statuses, not check runs: o-o
  #846; permissions exactly `pull-requests: read, statuses: write, actions: read, contents:
  read`, guarded by a workflow-permissions test, o-o #839); `gate-verified` (GitHub-hosted) so a
  `main` push with a verified trailer skips the suite; `CI_GATE_ONLY=1` makes PRs run `fast.yml`
  only. Inert until switched on.
- Harden both scripts (prata #58 review; o-o ported it): gate-status requires exactly 2 parents,
  `parents[1] == head`, `parents[0]` on `main` (`compare/<p0>...main` `identical|ahead`);
  gate-verified requires the same tree AND the same first parent (checks using `HEAD^1`, e.g.
  `check:extension-version --base HEAD^1`, depend on the parent). Accept only `workflow_dispatch`
  gate runs.
- Under the gate the whole run must be green: a non-required job (prata's `extension-e2e`)
  becomes required in effect. Say so in the docs.
- Switch-on order: save the ruleset (`gh api .../rulesets/<id> > before.json`); pin `static`,
  `test`, `e2e` to GitHub Actions (`integration_id` 15368); prove on a scratch PR whose head has
  `[skip ci]` (push the merge to `gate/pr-<N>`, dispatch verify + gate-status by hand: expect
  `CLEAN`); then in one step `CI_GATE_ONLY=1`, `review` required, strict off (strict + queue =
  every PR `BEHIND`), squash only, `require_extra_approval_for_unattributed_changes: false`
  (factory default `true`; o-o's false). Canary: a docs-only PR merged by the queue.
- Minter trap (`ci-runner-mint` "foreign", reported to o-o's orchestrator): a run whose first
  listed jobs are all GitHub-hosted (a `main` push's `gate-verified`, box jobs `needs` it, so not
  listed yet) is marked foreign and never served (prata run 48317237623 sat 2 h; a rerun keeps
  the id). Under the gate `main` pushes skip their box jobs, so only an unverified push hits it;
  until the minter is fixed, force-cancel such a run (it holds `main`'s concurrency group).

## Flaky quarantine (o-o ADR 0077; port when the suite is large enough to flake)

Every test job uploads its report on every attempt; `pnpm ci:history` reads trusted runs (pushes
and manual runs whose tree landed on a trusted branch); a test with ≥ 2 flakes in the newest 100
trusted runs is quarantined until 10 passes in a row, never a consistently failing one; the list is
published by gate/trusted runs, resolved by `quarantine-plan` at the start of each run, applied by
name (`testNamePattern`, `grepInvert`), fail-open; quarantined tests still run in their own job and
fail the required aggregates if they fail every attempt; one issue per quarantined test; a `main`
push applies no list.

## Pre-push hook, Node pin, e2e start, flake rules (o-o, 2026-12-07)

Read the o-o PR before porting (`git -C "$OO" show <sha>` beats `gh` on the shared API quota).

- Pre-push hook (o-o #787, `$OO/hooks/pre-push`, `$OO/cli/pre-push/`): `core.hooksPath=hooks` set
  by `package.json` `prepare` (`… install || true`: never fails an install); runs `format:check`,
  `check:static`, models drift (if the repo has models), the changed-unit tests and the tests that
  list files; ~1 min warm. It drops every `GIT_*` variable first (a linked worktree's hook gets
  `GIT_DIR`, and tests making temp repos wrote into the real shared `.git/config`), and the vitest
  configs drop them too (`dropHookGitVariables`); skips `refs/heads/gate/*`; an
  `<APP>_SKIP_PRE_PUSH=1` env skips it in an emergency.
- Listing imports (o-o #791, `$OO/platform/vite/listing-imports.ts`): a test that lists files (e.g.
  every `cli/*/main.ts`) imports its listing, so changed-import selection sees a new file; no `**`.
- e2e start (o-o #790, `$OO/cli/e2e-run/`): start the e2e server while the runs are listed, side by
  side; stop it if nothing is selected; a failed listing counts as selected.
- Node ≥ 24.16 < 25 (o-o #792): `engines` range, `.nvmrc`, the setup action feeds setup-node the
  range and a guard step fails a Node outside it; only if the repo needs it or shares o-o's setup.
- Flake rules (o-o #785/#788/#792/#796/#798): no wider timeouts or retries to fix a flake; assert
  wall-clock time only when time is the point, relative to the configured deadline, else wait for
  the state (the suite's timeout is the only bound); event-driven "quiet" waits, not 1 ms polling;
  per-turn bounds tied to the deadline; correctness tests without deadlines, stopped by the test's
  abort signal; RPC/integration files share a worker's module cache with a warm-up in setup, so the
  first test pays no module loading; slow tests get cheaper (profile), not longer timeouts. Prove a
  fixed test still catches its bug by injecting it.
- Strict Playwright gates (Prata #66): `failOnFlakyTests: Boolean(process.env.CI)` at the root,
  one diagnostic retry, `trace: 'retain-on-first-failure'`. Upload traces on failure. Prove each
  project exits nonzero in CI with a temporary test that fails only on attempt zero.
- Worker isolation (Prata #67): closing a page doesn't drain its server writes. When tests reuse
  a learner, reset in one transaction using the production deletion locks and version bump. That
  rejects stale plans and waits out writes already saving. Test both orderings by pausing a save
  and by carrying a pre-reset version across the reset; remove the bump to prove the tests fail.
- Load tests on the box: short windows, `setsid` process groups stopped by recorded IDs, never
  while box CI is merging.

## Porting checklist

1. Copy the shapes, rename everything o-o-specific (`o-o/production/output`, project names, Workers,
   shard counts, models jobs, extension jobs); grep the port for `o-o` before review
   (`unadapted-port`).
2. Start GitHub-only (17-job layout scaled to the app), get a PR run green, record durations.
3. Add `deploy-production` off (no `DEPLOY_PRODUCTION`) before move day; a `main` push then notes
   that the deploy is off.
4. Box opt-in, `fast.yml`, gate and quarantine after, each its own reviewed PR, workflow pushes
   over SSH; prove the box path with one manual `runner=box` run.
5. `package.json` `provision.factory.github.requiredChecks` names the aggregates.
6. Joining the box: repo added to the `magoz-box-ci` App installation (owner); box worker counts
   sized for two concurrent full runs (CPU pressure < 25%); `main` pushes follow `RUNNER`, deploy
   and write-token jobs on `ubuntu-latest` with no GitHub cache restore.
7. Pre-push hook with `GIT_*` dropped (hook and vitest configs), `gate/*` skipped, skip env;
   listing imports for tests that list files.
8. e2e server starts beside the listing; Node `engines` range + `.nvmrc` + setup guard.
9. Flaky tests fixed by the flake rules above, never by wider timeouts or retries.
10. Box PR runs come from `pull_request` events (`vars.RUNNER`), not dispatches; a run pending
    with 0 jobs past 10 min → recreate the PR.

Traps: a PR whose base moved into a conflict runs no `pull_request` workflow at all (no check
appears; a watch on its checks never ends): check `mergeable` and merge the base in first (prata
#14); a re-run keeps its original run's `vars` (and commit): re-running a run from before
`DEPLOY_PRODUCTION` was set deploys nothing, so turning the deploy on takes a new push to `main`; a
PR into a non-`main` base runs no `verify` (o-o's track relied on the gate); e2e on
GitHub needs Docker only if the stack starts containers; `queue: max` is valid GitHub syntax that
actionlint flags; the deploy's checkout must be the branch `main`, not a detached head.
