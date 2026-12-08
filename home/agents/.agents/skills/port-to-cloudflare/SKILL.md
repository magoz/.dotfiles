---
name: port-to-cloudflare
description: Port one of the owner's apps off the old stack (Next.js/React on Vercel, Effect 4, Drizzle on Neon, Better Auth OTP, Resend, Vitest/Playwright, GitHub-hosted CI) onto the new stack o-o proved (Effect UI SPA, no React, over a Cloudflare Worker with an Effect HttpRouter and Effect RPC, Durable Objects for per-entity state, Alchemy owning Cloudflare, Hyperdrive to Neon, 1Password items through provision, e2e on the prebuilt Worker, the box's self-hosted CI) and cut production over from Vercel on move day. Use when asked to port, migrate or move an app to the new stack, to Cloudflare, Workers, Alchemy or Effect UI, off Vercel, or off React/Next; to plan or run its move day; or to continue such a port.
metadata:
  opencode/slash: 'true'
---

# Port an app to the new stack

o-o is the reference implementation: it ran the whole move (Next → TanStack → Effect UI SPA, Vercel
→ Cloudflare). This skill is the generic runbook distilled from it. It points at o-o's files rather
than copying them: read the file it names, then adapt, never paste (o-o is single-owner, has six
Workers and a session runtime most apps don't need).

`$OO` = `/home/magoz/dev/repos/o-o` on `main` (`git -C "$OO" pull --ff-only` first). o-o's track
merged into `main` on move day, 2026-12-06 (#746), and is frozen; its worktree
`/home/magoz/dev/repos/o-o-feat-native-session-runtime-effect-ui` holds the same paths as of then.
"o-o ADR NNNN" is `$OO/docs/adr/NNNN-*.md`. o-o's move day as run: the Move day item of
`$OO/plans/native-session-runtime.md` (until phase 4's G deletes the plan; then git history); its
lessons in o-o ADR 0071 and `$OO/plans/ci-deploy-setup.md`. ADRs hold no run logs (o-o #752).

| Topic                                   | Reference                                  |
| --------------------------------------- | ------------------------------------------ |
| Alchemy stack, stages, secrets, R2, DOs | `references/alchemy.md`                    |
| React → Effect UI, page by page         | `references/effect-ui.md`                  |
| WebSockets, voice, audio, token minting | `references/realtime.md`                   |
| CI: verify.yml, box, gate, fast tier    | `references/ci.md`                         |
| Move day and rollback                   | `references/move-day.md`                   |
| Multi-user: users, roles, invites       | `references/multi-user.md`                 |
| Local setup, values, factory runs       | the `provision` skill                      |
| Checking the running app                | `$OO/.agents/skills/verify-app/SKILL.md`   |
| Concurrency (DOs, timers, leases)       | the `formal-verification` skill            |

## Authority and standing rules

- The target repository's own `AGENTS.md`, patterns and ADRs win over this skill and over o-o. Read
  the nearest `AGENTS.md` before touching a boundary.
- Every phase lands as reviewed PRs into one long-lived track branch (o-o:
  `feat/native-session-runtime-effect-ui`); `main` takes urgent fixes only, each ported to the track
  ("main #N" in the title). Move day merges the track into `main` (`references/move-day.md`).
- Reviews: every PR gets an agent review; accepted blockers and should-fixes become rows of
  `docs/review-findings/<PR>.md` when the repo keeps that ledger (o-o `docs/review-findings.md`).
  The `review` commit status is set only on the exact reviewed head, once ready and green.
  The `pr-reviewer` agent has no shell: it reads files only, so the orchestrator (or CI) runs
  `tsc`, lint, tests and `drizzle-kit check` on the reviewed head before setting `review`.
- Process safety: never kill a process you did not start, not even a stale-looking one: check it is
  your shell's child or a PID you recorded. Background test runs use `timeout: 0` and log to a file.
- Delegating: a subagent works in its own worktree (`git worktree add` off `origin/main` or the
  track, then `provision env --repo <wt> --database --non-interactive`); subagents only read inside
  their directory, so start one with a one-line prompt, `session_move` it to the worktree, then
  send the task. Its references go in as one gitignored text bundle (`.ref/o-o-reference.txt`,
  files concatenated with headers): a `.ref/` tree of `.ts` files is picked up by `tsc`, lint and
  Vitest. `git rev-parse --git-path info/exclude` in a worktree is the main
  checkout's shared file: add `.ref/` there once, not per worktree. Tell it to run suites in the foreground with explicit timeouts: a child session that ends
  its turn "waiting for background notifications" stalls (prata M1).
- Cleanup code (reapers, `down`, sweeps) ships dry-run first and is proven against other checkouts'
  resources before it deletes anything (o-o #686's test-pg reaper deleted 9 foreign containers:
  Docker 29 prints `<no value>` for a missing label).
- `pnpm docs:check`-style checks resolve every backticked path and identifier: a plan that names a
  file before it exists fails, and so does one naming a path only an ignored build dir (`dist/`,
  `.proof/`) holds. Write future files as plain words, or add them to the allowlist with the PR that
  creates them.
- Workflow files: the box's `gh` login has the `workflow` scope since 2026-12-07, so PRs changing
  `.github/workflows/*` merge normally; a login without it pushes them over SSH
  (`git@github.com:<owner>/<repo>.git`).
- Secrets: never print `.env*`, connection strings or keys; check presence with
  `grep -c '^KEY=' .env.local`. `provision factory`, `op`, Cloudflare tokens and DNS are the owner's
  (the `provision` skill's table). Give the owner the exact command and wait.
- Never run `alchemy unsafe nuke` (account-wide, ignores protection; o-o ADR 0072). Never deploy
  `production` by hand (the state store takes no lease; CI's concurrency group is the lock).
- No previews. Deployed stages: `production` (from `main`, from its 1Password item) and one or two
  soak stages from env files, deployed by hand. Never deploy a stage on a `provision` lease database
  (Neon deletes it at expiry: o-o's `pr` stage lost its database on 2026-11-26).
- Concise prose; plans end with open questions for the owner.

## Phases

Each phase: what to do, its exit criteria, the owner's decisions, the traps o-o hit. Don't start a
phase before the previous one's exit holds, except Phase 3 pages, which may start once Phase 2 has
the RPC plumbing and one feature.

### 0. Assess and plan

Inventory the app (counts go in the plan):

```bash
rg -l "'use server'" | wc -l                       # server actions → RPC groups
rg --files -g 'page.tsx' | wc -l; rg --files -g 'route.ts'  # pages; API routes → HttpRouter
cat vercel.json; rg -n "after\(|unstable_after"    # crons, build cmd, post-response work
rg -n "VERCEL_|OIDC|@vercel/|workflow|next/image|next/font|next/og|revalidate|'use cache'"
rg -ho "Config\.(String|Redacted|Number|Boolean)\('[A-Z_]+'|process\.env\.[A-Z_]+" | sort -u
rg -n "WebSocket|AudioWorklet|getUserMedia|serviceWorker|EventSource|ReadableStream"
rg -n "from 'pg'|@effect/sql-pg|drizzle-orm/node-postgres|@react-email"
jq '.dependencies|keys' package.json; ls .github/workflows 2>/dev/null
vercel env ls production   # names only, from the linked checkout
```

Write `plans/cloudflare-port.md` in the app repo (shape: `$OO/plans/cloudflare-port.md`): goal,
inventory table (piece → its Cloudflare shape), the owner's decisions table, the phase checklist
with exit criteria, open questions. Lasting decisions become ADRs as they ship; the plan is deleted
when the port is done.

Owner decisions (ask, record with date):

- Branch: one track branch, `main` frozen to fixes? Soak stage name(s)?
- Production domain and Cloudflare account (zone must be in the deploy's account).
- Which secrets rotate on move day (`BETTER_AUTH_SECRET` signs everyone out; a new encryption key
  means every stored credential is reconnected by hand; a new VAPID pair re-subscribes devices).
- AI calls keep Vercel AI Gateway (o-o did; Workers have no Vercel OIDC, so `AI_GATEWAY_API_KEY`)?
- Multi-user? o-o's RPC wrapper (`ownerCall`) is single-owner; users, roles and admin need the
  app's own auth layer.
- PWA scope (offline shell or none), parity bar (pixel parity or "same behaviour"), dependency bumps.

Bump traps (prata M1, PR #8): Drizzle rc.6's Node transport is a side-effect import that Next's
Turbopack drops (`sideEffects: false`): every connection fails "no transport" in `next build` while
Vitest passes, so pass the transport layer to each pool explicitly; the driver treats
`sslmode=require` as unverified TLS (rewrite to `verify-full`); Better Auth 1.7.x validates the
cookie-cache payload against its user schema, so a nullable `User.name` (invited users) silently
disables the cache (`name text NOT NULL DEFAULT ''`, as o-o); SQLSTATE walkers must follow Effect
`Cause`s, not only `.cause`; Neon computes that scale to zero need a connect timeout ≥ 10 s.

Prerequisites to list in the plan: `effect` ≥ 4.2.0 (`effect/ui` ships in it), Drizzle with its own
Postgres driver (o-o ADR 0043; 1.0.0-rc.6+), Alchemy 2.0.0-beta.88+ (state store v9), Node
`>=24.16 <25` in `engines` (o-o #792; `references/ci.md`).

Exit: plan merged on the track; every decision answered or listed open; inventory complete.

Traps: old-stack env names baked into code (`VERCEL_URL`, `VERCEL_ENV`, `VERCEL_PROJECT_*` in auth
origin config or migration guards) silently fall through on Workers: list each reader. `after()`
work has 30 s after the response on Workers (`waitUntil`); anything longer needs a DO.

- Check the production domain's nameservers before deciding anything about it (DoH:
  `curl -s -H 'accept: application/dns-json' 'https://cloudflare-dns.com/dns-query?name=<zone>&type=NS'`;
  the box has no `dig`). Eat's `eat.oox.sh` is on Vercel DNS, and `oox.sh` carries other
  services too (the `infra` skill). A Worker custom domain needs its zone in
  the deploy's Cloudflare account, so a zone on Vercel DNS means one of three things: a new domain
  on a Cloudflare zone (o-o.co, magoz.com, saganord.com are there; Aha's precedent is
  `aha.o-o.co` with a Vercel redirect), moving the zone (an attended infra change), or Cloudflare
  for SaaS. A new domain changes the origin: the PWA is reinstalled, every session ends, MCP
  clients change their URL, OAuth redirect URIs and CORS change. Rollback becomes "unpause
  Vercel", with no DNS change at all.
- MCP continuity: snapshot production's `tools/list` before porting and make the new server
  equal it (a contract test). Keys stored as hashes in the same database survive the move, so
  clients change at most their URL. `@modelcontextprotocol/server` 2.x (`createMcpHandler`,
  stateless) runs on workerd unchanged (it has a `workerd` build, no shims; eat spike
  2026-12-06). Workers cancel on disconnect: to keep a write and its audit atomic, set the
  `enable_request_signal` compatibility flag and wrap the whole request in `waitUntil`
  (`cloudflare:workers` export); either one alone loses the audit or never interrupts reads.
  Local `wrangler dev`/workerd never see a client disconnect: test cancellation through a front
  Worker that aborts its call.
- Subagents (`explore`, `general`) cannot read outside their working directory. Give them
  references through a copy inside the worktree: `git archive origin/main` of o-o and this
  skill into `node_modules/.ref/` (a top-level `.ref/` is picked up by vitest's test search; every
  tool ignores `node_modules`; recopy after a reinstall that wipes it). Never copy credential
  files. `pr-reviewer` has no shell: hand it the diff, a clean base tree (`git archive <base>`)
  and the plan as files there, and name the review axes (Spec, Standards, Knowledge), or it stops.
  If a subagent dies on a provider block, retry in a fresh session with a shorter brief.
- Stacked PRs (a large phase split into PR-a → PR-b → PR-c): `verify.yml` only runs on PRs into
  `main` or the track, so start it by hand on upper branches. Merge the bottom one, then
  `gh pr edit <next> --base <track>` BEFORE deleting the merged branch: deleting a PR's base
  branch closes the PR. Squash-merging leaves the upper branch carrying the original commits:
  rebase it onto the track (dropping them) before merging it.
- Parallel page PRs collide on shared kit pieces and on deviation numbers: name one owner for each
  new kit piece up front, and hand out V-number ranges per PR (or renumber at each rebase).
- Agent-run review UIs (the per-run object's pause answered from a page): record which answer was
  sent (accept vs cancel) per request; a cancel whose outcome is unknown, failed, dropped or
  aborted ends quietly, never with "couldn't confirm this was saved" copy. On a remount that
  replays the log from seq 0, keep answer buttons off until Postgres confirms the request is still
  open. eat hit both twice (recipes, planner); brief the first surface's pattern to the others.

### 1. Platform

Build `platform/cloudflare/stack.ts` + `alchemy.run.ts`, the Worker entry, Hyperdrive, local dev,
the 1Password items and the deploy CLI. Details: `references/alchemy.md`.

1. Stack: Web Worker as `Cloudflare.Website.Vite` (SPA assets, `notFoundHandling:
   'single-page-application'`, `runWorkerFirst` for `/api/*` and any other server path), placed
   next to Neon (`placement: { region: 'aws:<neon region>' }`), Hyperdrive to the direct Neon URL,
   per-stage secrets (`stageSecrets`: production → 1Password item, soak → env file, `alchemy dev` →
   `.env.local`), state in the account's State Store for deploys and local for `alchemy dev`, DO
   Workers under `RemovalPolicy.protect()` on production. o-o: `$OO/platform/cloudflare/stack.ts`.
2. Worker entry: `fetch` → Effect `HttpRouter` with lazily imported routes (`lazyRoute`), `scheduled`
   for Cron Triggers, DO class exports. o-o: `$OO/platform/cloudflare/web-worker.ts`,
   `$OO/src/server/http/app-router.ts`, `$OO/src/server/http/worker-fetch.ts`,
   `$OO/src/server/http-policy.ts` (`workerFirstPaths`).
3. Database: Drizzle Postgres driver over `cloudflare:sockets` to Hyperdrive's per-request URL, Node
   TCP elsewhere; URLs normalised to `sslmode=verify-full`; migrations over the direct URL (o-o ADR
   0043, `$OO/src/lib/services/db/database-url-source.ts`, `$OO/platform/cloudflare/database.ts`).
4. Local dev: `pnpm dev` = `portless run alchemy dev`; `pnpm env:local` (per-checkout Docker dev
   Postgres labelled `dev.checkout=<path>`, local secrets, `.env.test`, migrations; `down --yes` for
   teardown) as `provision.setup`/`teardown` (`$OO/cli/env-local/`, `$OO/cli/AGENTS.md` ENV LOCAL).
5. `package.json` `provision`: `"platform": "cloudflare"`, `"env": "op://provision-dev/<repo>-dev"`,
   `setup`, `teardown`, `factory.steps` (`neon`, `ai-gateway`, `resend`, `secrets`, `github`),
   `factory.github.requiredChecks` (`static`, `test`, `e2e`). Copy `$OO/package.json`'s key.
6. Items: the owner runs `provision factory --checkout <throwaway checkout declaring cloudflare>
   --import-from vercel --secret … --dry-run`, then without `--dry-run`, then `--on-existing reuse`
   (the `provision` skill, "Cloudflare apps"). Leave `github` out until move day; on a live app
   `resend` too (rotating deletes the key Vercel's sign-in mail uses).
7. Deploy CLI `pnpm cf:deploy --stage <s> [--env-file <f>]`: `check:static`, `check:worker-size`,
   migrations, `alchemy deploy`; refuses lease databases, pooled URLs, shell overrides of item
   fields, e2e variables, and production off a clean `origin/main` (`$OO/cli/cloudflare-deploy/`,
   `$OO/cli/AGENTS.md` CLOUDFLARE DEPLOY). Smoke: `pnpm cf:smoke --url <origin>` (`/login` 200 HTML,
   `/api/health` `{ ok: true }`).

Exit: `provision env --repo <checkout>` + `pnpm dev` serve the Worker locally; a soak stage deploys
with `pnpm cf:deploy --stage <soak> --env-file .env.<soak>` on a durable Neon branch and
`pnpm cf:smoke` passes; `pnpm check:worker-size` under budget.

Owner: Cloudflare account and login (`alchemy profile`), the soak stage's Neon branch (durable, no
expiry), the factory run, the `alchemy state bootstrap` (`references/alchemy.md`).

Traps: workerd throws on `fetch(…, { redirect: 'error' })`: send `redirect: 'manual'` and refuse
3xx yourself (prata P7: every AI Gateway call failed on the Worker); `import 'server-only'` does not
resolve in the Worker build: swap it for an empty module (the client boundary plugin stays the
guard); workerd's `DecompressionStream` takes every write at once (a 16 KiB pull source through
`pipeThrough` inflated a 3.7 GiB gzip bomb to +1.2 GiB RSS): write the next slice only after the
output was read and the inflater idled, and prove bounds with a high-ratio bomb inside workerd
(prata P6); budget memory per request against 128 MB (a 30 MB JSON import peaked at +165 MiB on
Node); a Worker over 64 MiB uncompressed is refused (measure with Alchemy's own build); a cold
isolate evaluates every statically imported route (o-o: lazy routes cut a cold `/rpc` from 0.6-0.7 s
CPU to 0.2-0.3 s); Workers `fetch` ignores a socket `lookup` and sockets refuse pinned IPs (SSRF
checks per request, mail connects by name; the per-request check still resolves the host through
`node:dns` and refuses unless every address is public, then `redirect: 'manual'` re-checks each hop:
`$OO/platform/cloudflare/shims/public-http-transport.ts`. Skipping the DNS step is not o-o parity:
eat's first port did, and was reversed; verify any "as o-o does" claim in o-o's code before
accepting it); Node-only modules need build-time swaps
(`$OO/platform/cloudflare/worker-module-swaps.ts`).

### 2. Server

- Routes → `HttpRouter` routes under `/api`, each `lazyRoute` importing its `*-live.server.ts`
  program on request. Request data through services (`CurrentRequest`, `ResponseCookies`,
  `$OO/src/lib/services/http-request/`), never async-local storage. Keep as HTTP only what carries
  bytes or streams (downloads, audio, NDJSON streams, webhooks, OAuth callbacks, `/api/auth/*`).
- Server actions → Effect RPC (o-o ADR 0042): one `RpcGroup` per feature in `src/domain/<F>Rpcs.ts`
  (Schemas, `Schema.TaggedError`s, `Unauthenticated` on every RPC; imports `effect` only), handlers
  in `src/server/<f>/<f>-rpc-handlers.server.ts`, one RPC server built per request at `/api/rpc`
  loading only the called group (`$OO/src/server/rpc/rpc-server.ts`, `app-rpcs.ts`,
  `owner-rpc.ts`; `$OO/patterns/EFFECT_RPCS.md`). Typed payloads, never `FormData`; no redirects
  from handlers (navigation is the client's). Port the action's Effect program, not its wrapper.
- Auth: Better Auth on the request's `Db` pool, `/api/auth/*` as a route, origin from `APP_ORIGIN`
  (the stack binds the Worker URL or custom domain), OAuth callbacks trust the configured origin,
  never forwarded headers. React Email templates → static HTML from a snapshot test
  (`$OO/src/lib/services/resend/emails/otp-html.ts`). Better Auth reads `NODE_ENV` at module load
  and the stack binds none, so on Workers it is not in production mode: rate limits off, a missing
  secret falls back to its public default. Pass `secret` (fail closed), `rateLimit: { enabled:
  true, storage: 'database' }` (isolates don't share memory) and `ipAddressHeaders:
  ['cf-connecting-ip']` explicitly, bind `NODE_ENV=production` on deployed stages, and run the
  auth hardening tests under `NODE_ENV=production` (its origin check is off under `test`) (prata
  P4 review).
- RPC defects: `Schema.Defect` sends a handler defect's message and cause to the browser, and a
  failing request-services layer is logged raw by `HttpEffect.toWebHandler`: build request
  services first (sanitized report + bare 500) and catch defects into a fixed `'Internal error'`.
- Post-response work: `after()` → `waitUntil` (≤ 30 s after the response, for all the work one
  response schedules: chained steps add up, prata's finish was 15 s + 20 s;
  `$OO/src/lib/services/runtime/wait-until.ts`, `$OO/src/server/rpc/run-past-disconnect.ts`);
  longer or must-not-lose work → a DO with an alarm.
- Crons, Vercel Schedules, Queues, Workflow → a Cron Trigger on the Web Worker for global sweeps;
  per-entity timers as a DO with an alarm (`$OO/platform/cloudflare/schedules/`), plus an hourly
  reconcile that re-arms every timer from Postgres (o-o ADR 0075: timer storage starts empty on a
  fresh stage, a restore or a deleted class, and nothing says so; `rt-ui` ran a week without its
  dream timer). Live per-entity state (sockets, a session, a room) → one DO per entity.
- Multi-user apps: replace `ownerCall` with the app's own per-call auth (user proof, roles, admin
  layer), same shape: typed refusal, `Unauthenticated` signs out, only unexpected failures reported.
  The full variant (middleware, scoping, DO naming, MCP, bootstrap, isolation tests):
  `references/multi-user.md`.

Exit: no `'use server'` left on the track; every action has its RPC with a `test:rpc` case
(in-process, signed in, real DB); every route has a test; `pnpm check:worker-size` passes.

Owner: which HTTP routes stay public; multi-user auth shape; anything changing product behaviour.

Traps: a DO class dropped or renamed deletes all its objects (`references/alchemy.md`); a busy DO
keeps old code until idle, so old and new code meet across a deploy (o-o review category
`mixed-deploy`: new durable fields optional, protocol versions both ways); a required field added to
a durable request makes old requests undecodable.

### 3. Client

React → Effect UI, page by page, in `src/app/` (o-o ADR 0057, `$OO/src/app/AGENTS.md`; Effect UI's
guide `node_modules/effect/ai-docs/src/90_ui/index.md`). Mapping and patterns:
`references/effect-ui.md`.

Per page: a lazy page mirroring the URL, the feature's client service (`layerRpc`, `layerMemory`),
queries and Commands with `Query.Tag` invalidation, kit pieces over `effect/ui/kit`, Story/Scene/Play
tests, then **parity screenshots**: the old app (Vercel production or `pnpm dev` on `main`) and the
new (`pnpm dev` on the track) at desktop and phone widths, light and dark, same data, via
`agent-browser` (o-o's `verify-app` skill for sign-in). Differences are fixed or listed in the PR
body as product decisions for the owner, then recorded in the ADR's "Product decisions".

Exit: every route has its page; React, Next, TanStack, Base UI and their kin are gone from
`package.json`; the client boundary (`$OO/platform/vite/client-boundary.ts` + lint) holds; one e2e
spec per feature's main flow; parity table in the plan, each page signed off by the owner.

Owner: each parity difference; the PWA's offline scope; design changes (none silently).

Traps: Effect UI is a preview inside `effect`: pin it, read its source when the guide is silent,
track workarounds (`$OO/docs/upstream.md`); never port React code line by line, rebuild the
behaviour; a client chunk importing `src/lib/**` or `*.server.*` must fail the build.

### 4. Tests

Tiers (o-o `$OO/patterns/TESTING_STRATEGY.md`, `package.json` scripts):

| Tier          | Command                    | Runs                                                      |
| ------------- | -------------------------- | --------------------------------------------------------- |
| unit + client | `pnpm test:unit`           | Node, colocated; `app` project for Story/Scene/Play       |
| db            | `pnpm test:db`             | `pnpm test:pg` container, one template copy per worker    |
| rpc           | `pnpm test:rpc`            | RPCs and routes in-process, signed in, own copies         |
| workers       | `pnpm test:workers`        | DOs and Worker code inside workerd (`vitest.workers.config.ts`) |
| build         | `pnpm test:build`          | prebuilt Workers equal Alchemy's deploy build             |
| e2e           | `pnpm test:e2e`            | Playwright on the prebuilt Worker under `alchemy dev`     |
| e2e dev smoke | `pnpm test:e2e:dev-smoke`  | a few specs on the Vite dev server                        |

- Parallel test databases (o-o ADR 0061): `pnpm test:pg` = per-checkout tmpfs Postgres on the host
  network, `CREATE DATABASE … TEMPLATE` per worker, the reset permission bound to that container
  (`O_O_TEST_PG_URL`-style), never an env file; `$OO/cli/test-pg/`,
  `$OO/src/lib/services/db/testing/test-databases.ts`.
- e2e on the prebuilt Worker (o-o ADR 0064): `pnpm test:e2e:build` builds every Worker as deploy
  does into `.alchemy/e2e-build/`, the stack serves it under `alchemy dev` for e2e only, 30 s test
  budget; one server, per-worker databases chosen per request by cookie/header bound to local
  Hyperdrives (`$OO/platform/cloudflare/e2e-databases.ts`, `$OO/e2e/fixtures.ts`).
- A DO an e2e request reaches learns its database from its caller; timers and global hubs run as
  singleton specs after the parallel projects (`$OO/e2e/AGENTS.md`).

Exit: every tier green locally and as CI will run it; no `vi.mock`; durations recorded for shards.

Traps: Docker bridges appearing abort Chromium requests (`net::ERR_NETWORK_CHANGED`): keep test
Postgres off bridges; a stand-in looser than the platform (DO storage's 100-parameter limit, a dead
isolate) proves nothing: prove platform behaviour in workerd (review category `platform-stand-in`);
`alchemy dev` leaks sandbox containers on kill (o-o ADR 0061 consequences); a flake is never fixed
by a wider timeout or a retry (`references/ci.md`, flake rules).

### 5. CI

Port o-o's workflows, adapted (`references/ci.md`): `verify.yml` with required aggregates `static`,
`test`, `e2e` (non-draft PRs into `main`, pushes to `main`, manual runs), `deploy-production` after
them, gated by `vars.DEPLOY_PRODUCTION`, in the `production` Environment; the box opt-in
(`runner=box` / `vars.RUNNER == 'box'`, `main` pushes included; never the deploy or write-token
jobs), sized for two concurrent full runs; `fast.yml` on PR pushes while `RUNNER` is `box`; the
merge gate on `gate/pr-<N>`; flaky quarantine; ruleset; the pre-push hook, listing imports, the e2e
server started beside the listing, and the flake rules (no wider timeouts or retries).

Exit: a PR's `verify` run green on GitHub-hosted runners; the `main` ruleset requires
`static`, `test`, `e2e` and the `review` status (set at move day by `provision factory --only
github` if not before); `deploy-production` present, off; one manual `runner=box` run green if the
repo joins the box.

Owner: join the box (shared `ci` user across repos, two full runs at a time across all; the repo
added to the `magoz-box-ci` GitHub App installation), Actions minutes budget, required checks.

Traps: GitHub counts skipped (draft) checks as passing, so `review` is set only after a ready run
is green; the ruleset counts only `pull_request`-event checks (a dispatch on the PR head never
satisfies it); the deploy never runs on or reads from the box (`untrusted-gate`);
`deploy-production`'s `if` reads its needs' results explicitly, never an implicit `success()`
(`references/ci.md`); a re-run keeps its run's `vars`; GitHub installation tokens are ~520-char
JWTs, so no length or format checks on them.

### 6. Move day

`references/move-day.md`: prerequisites (items, the shared deploy token proven alone, state store,
R2/infra adopted, a data rehearsal on a Neon branch of production, credential reconnect UX), then in
order: stop Vercel, retake stats, merge track → `main`, restore point, DB check, Resend rotation,
GitHub Environment + `DEPLOY_PRODUCTION`, domain detach → CI deploy → smoke, domain checks, data
steps, reconnects, timers, old secrets removed, final checks; rollback paths.

Exit: production serves from Cloudflare on its domain, smoke green, owner signed in and checked
the core flows; Vercel paused, not deleted.

Proven on o-o (2026-12-06): Vercel pause, Git deployments off and domain removal through Vercel's
API, and the apex record's deletion through Cloudflare's with the owner's Alchemy OAuth token (exact
calls in `references/move-day.md`); a new push, not a re-run, turns the deploy on; DNS negative
caching after the record's deletion (up to 30 min: judge on public resolvers); production then moved
to the factory's shared `ci-deploy` token, which every port uses (no per-project token;
`references/alchemy.md`: the `github` step's `--on-existing overwrite` never on a repository whose
ruleset differs from the factory's); data steps verify → hydrate → reconnects → arm → verify
`--complete`; GitHub's MCP takes a bearer PAT (no DCR).

Learned on eat (2026-12-07, owner skipped soak, rehearsal and restore point; Neon PITR 7 days as
fallback, pause time recorded): the merge's push sat queued 68 min on the box after a GitHub Actions
outage, so downtime was ~75 min, not 20–25. Before pausing Vercel check githubstatus Actions and the
box queue; when the Worker gets a new domain and no stateful cron conflict exists (e.g. 0 Withings
connections), consider pausing Vercel only once `deploy-production` has started. Vercel from the
owner's CLI login, no token: `vercel api "/v9/projects/<prj>?teamId=<team>" -X PATCH --input -`
with `{"gitProviderOptions":{"createDeployments":"disabled"}}`, then
`vercel api "/v1/projects/<prj>/pause?teamId=<team>" -X POST` (ids in `.vercel/project.json`).
The factory's shared deploy token deployed eat first time (no separate proof). `opencode reload`
may print a stack trace yet reload; confirm with `opencode mcp list`. `cf:cron` by hand needs the
`provision-prod` service account token (owner only).

### 7. Cleanup (after two quiet weeks)

- Delete Vercel-only code, shims and the temporary cutover CLI/routes; drop `vercel.json` once the
  project is deleted (until then `git.deploymentEnabled: false`).
- Delete the Vercel project (owner), the rehearsal Neon branch, old soak stages
  (`alchemy destroy --stage <s>` from a matching Alchemy version), GitHub's old per-value secrets,
  variables and `preview` Environment.
- Supersede the Vercel ADRs; move plan decisions into ADRs; delete the plan; refresh `AGENTS.md`
  (stack line, commands, WHERE TO LOOK), README and patterns that still say Vercel/Next.
- Check the R2 key and AI Gateway keys rotate on a schedule (the deploy token is the factory's).
- Proven on eat (2026-12-08, the owner moved cleanup forward to day 1): delete the project with the
  owner's CLI login, `vercel api "/v9/projects/<prj>?teamId=<team>" -X DELETE
  --dangerously-skip-permissions` (agent mode needs the flag), then read it back (404). Check first
  that the Neon org isn't Vercel's integration (it would take the database). Delete GitHub's
  `Preview` Environment only: `production` is the deploy's own (names are case-insensitive).
  Retiring a protected infra resource (a soak bucket) takes two deploys: first flip its removal
  policy to `destroy()` (plans as no change), then drop the declaration (plans the delete). A bucket
  update also plans its S3 token as `~` (its policy input is unresolved until apply): an in-place
  `updateToken`, same id and value; prove with `pnpm cf:r2-keys -- --item production --dry-run`.

Exit: `rg -n "vercel|next/|react" --glob '!node_modules'` shows only history; docs check passes.

## prata: first steps

`/home/magoz/dev/repos/prata` (Next 16 PWA, Effect `4.0.0-rc.115`, Drizzle `1.0.0-rc.4` on `pg`,
Better Auth OTP invite-only and multi-user with admins, React Email, no CI workflows, `vercel.json`
build runs migrations). What is special:

- **Voice goes browser → Vercel AI Gateway directly** (`wss://ai-gateway.vercel.sh`, GPT-Live and
  Gemini Live, token in a subprotocol). The Worker only mints the ~60 s token, so no DO proxies
  audio: port `mintLiveToken` (`lib/services/ai-gateway/service.ts`) and the start action as an RPC
  and keep `lib/voice/` (pure) as is. `references/realtime.md` has the decision and the traps.
- **Audio worklets** (`public/audio/prata-*-worklet.js`) stay static assets loaded by a scoped
  client service; o-o's `Microphone.ts` is the Effect UI pattern.
- **Multi-user** (owner, 2026-12-06): keep users, roles, invites and per-user scoping; follow
  `references/multi-user.md` wherever o-o assumes one owner.
- **Domain**: `prata.oox.sh` is on Vercel DNS like eat's (`oox.sh`); production had one user and no
  meaningful data on 2026-12-06, so the plan proposes `prata.o-o.co` (one PWA reinstall). The new
  `public/sw.js` still never caches `/api/*`, HTML or the Live socket and deletes `prata-*` caches
  it doesn't own.
- **Streams and bytes**: `/api/meaning` (NDJSON), `/api/practice-audio/...` (TTS bytes),
  `/api/export` (download) stay HTTP routes; 24 action files (34 with their tests) become RPC
  groups.
- **`after()`** × 5 (finish, recover, practice start, practice page warm-up, passage
  re-assessment), all best-effort: `waitUntil` with budgets under 30 s; measure the warm-ups.
- State as of 2026-12-06: `plans/cloudflare-port.md` on the track `port/cloudflare`
  (`/home/magoz/dev/repos/prata-port-cloudflare`).
- **Origins**: `lib/services/auth/auth-origin-config.ts` reads `VERCEL_*`; migrations guard on
  `VERCEL_ENV` (`lib/services/db/deploy-migrations.ts`): replace with `APP_ORIGIN` and `cf:deploy`.
- Bumps first: `effect` to ≥ 4.2.0, Drizzle to its own Postgres driver (drop `pg`), on `main` as
  normal PRs while it still runs on Vercel, then the track.
- Text calls may use Vercel OIDC today: on Workers every Gateway call needs `AI_GATEWAY_API_KEY`.
- Ask the owner: domain, which secrets rotate (a new `BETTER_AUTH_SECRET` signs every learner out),
  soak stage name, whether conversations get a DO later (liveness and the 90 s takeover work in
  Postgres today: port first, redesign after).

## Report

At the end of each phase: what landed (PRs, SHAs), exit criteria with evidence (commands and
results, screenshots), traps met and how they were handled, decisions taken (with the owner's
words and date), open questions.
