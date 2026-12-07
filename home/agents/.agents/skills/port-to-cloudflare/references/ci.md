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
  manual run, as o-o since the two-run trial; the minter, not GitHub, admits one full run at a time.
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

- Box jobs on `main` pushes (owner decision 2026-12-07: all test CI on the box): their Actions
  runtime tokens are scoped to `refs/heads/main`, and anything on the box (shared `ci` uid,
  Docker) could plant entries in `main`'s GitHub cache under computable keys. So
  `deploy-production` restores no GitHub cache at all (fresh `pnpm install --frozen-lockfile`);
  it reads nothing a box-held token could write (prata PR #30 review; o-o #779 and geoplan-neo #52
  had the same gap).

## The `main` ruleset and review status

- Squash merges via PR only, no bypass; required checks `static`, `test`, `e2e` plus the `review`
  commit status; strict up-to-date when the repo wants it.
- `review` is set after an agent review passes, on the exact reviewed head, once the PR is ready
  and that commit's three checks show success (skipped draft checks count as passing on GitHub):
  `gh api repos/<owner>/<repo>/statuses/<sha> -f state=success -f context=review -f
  description='<reviewers>: passed'`. A new push needs the delta reviewed and the status again.

## The box (self-hosted, opt-in)

The owner's machine runs ephemeral, isolated runners (labels `self-hosted`, `box`; light runs
`box-light`), configured outside the repo (`/home/magoz/dev/repos/.review/box-ci-runner.md`, the
`infra` skill). Rules (o-o ADR 0076):

- One expression decides the layout: `box` when a manual run's `runner` is `box` or, for a PR,
  `vars.RUNNER == 'box'`; anything else (typos included) is `github`. A push to `main` is always
  `github`: the deploy's gates never run on the box or read its caches (review category
  `untrusted-gate`). `runs-on`, matrices and `if` repeat the expression (they cannot read `env`);
  steps read `env.CI_LAYOUT`.
- The box layout: five big jobs starting together instead of GitHub's 17 small ones; worker counts
  are single matrix values, retuned after hardware changes. The required names still report.
- One full run at a time across every repo the box serves (`verify-box` per repo; the machine's
  minter admits one full and one light run across repos). Unset `RUNNER` before draining the box,
  or runs wait until they time out.
- The box keeps caches (git mirror as alternates, `node_modules` snapshots, browsers, Vitest
  transforms keyed by lockfile, configs, Node and checkout path); jobs can poison what later jobs
  read, so box results gate merges with the review, never production.
- `ci-isolation.yml` (manual) proves a job cannot reach private addresses or write shared trees;
  rerun after any runner change.
- A failure seen only on the box is checked on `ubuntu-latest` before it is called a bug.

## The merge gate (the track's) and the fast tier

- Gate (`/home/magoz/dev/repos/.review/tm.sh`): one gate at a time; push the exact merge of tip and
  PR head to `gate/pr-<N>` over SSH (the `gh` token lacks `workflow` scope), dispatch
  `gh workflow run verify.yml --ref gate/pr-<N> -f runner=box`, find the run by its head SHA (never
  "the newest"), run `format:check` + `check:static` locally as an early fail, `gh run watch` with a
  timeout, merge only on `static`, `test`, `e2e` success and an unmoved tip, then check the track's
  tree equals the gated merge's; delete the gate branch. Refuse a merge that changes CI's
  definition unless the review covered it. `--local` (box down) runs the suites locally.
- `fast.yml`: on every PR push (drafts included) while `vars.RUNNER == 'box'`, not for a ready PR
  into `main` or `gate/*`; `format:check`, `check:static`, `test:unit` (changed-import tests first),
  DB, RPC and workerd tiers; no e2e; not required; per-job queues so one fast job of each kind runs
  at a time.

## Flaky quarantine (o-o ADR 0077; port when the suite is large enough to flake)

Every test job uploads its report on every attempt; `pnpm ci:history` reads trusted runs (pushes
and manual runs whose tree landed on a trusted branch); a test with ≥ 2 flakes in the newest 100
trusted runs is quarantined until 10 passes in a row, never a consistently failing one; the list is
published by gate/trusted runs, resolved by `quarantine-plan` at the start of each run, applied by
name (`testNamePattern`, `grepInvert`), fail-open; quarantined tests still run in their own job and
fail the required aggregates if they fail every attempt; one issue per quarantined test; a `main`
push applies no list.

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

Traps: a PR whose base moved into a conflict runs no `pull_request` workflow at all (no check
appears; a watch on its checks never ends): check `mergeable` and merge the base in first (prata
#14); a re-run keeps its original run's `vars` (and commit): re-running a run from before
`DEPLOY_PRODUCTION` was set deploys nothing, so turning the deploy on takes a new push to `main`; a
PR into a non-`main` base runs no `verify` (o-o's track relied on the gate); e2e on
GitHub needs Docker only if the stack starts containers; `queue: max` is valid GitHub syntax that
actionlint flags; the deploy's checkout must be the branch `main`, not a detached head.
