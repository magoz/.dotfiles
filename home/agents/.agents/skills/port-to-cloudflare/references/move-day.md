# Move day: Vercel → Cloudflare

Generic checklist from o-o's, run on 2026-12-06 (what ran: the Move day item of
`$OO/plans/native-session-runtime.md`; the lessons: o-o ADR 0071 and the deploy's runbook
`$OO/plans/ci-deploy-setup.md`). Everything below marked
"proven" ran on o-o's move day. Write the app's own copy into its plan with real names, owners and
counts, and walk it with the owner. **O** = the owner does it (credentials, dashboards,
`provision factory`, `op`); **A** = the agent may run it. Placeholders: `<app>`, `<owner>/<repo>`,
`<domain>`, `<zone>`, `<neon-project-id>`, `<prod-branch>`.

## Before move day (each item done and recorded in the plan)

1. **A** `package.json` `provision` declaration merged (`"platform": "cloudflare"`, `env`, `setup`,
   `teardown`, factory `steps`, `requiredChecks`). Phase 5's workflows on the track,
   `deploy-production` present and off.
2. **O** 1Password items exist: `provision-dev/<app>-dev` and `provision-prod/<app>-prod`
   (`provision factory … --import-from vercel`, steps without `resend` and `github`; the `provision`
   skill). The owner confirms every field `productionFields` names exists and is non-blank; the
   agent never reads them.
3. **O** Shared resources adopted (R2 or others): `pnpm cf:infra:check` → infra deploy →
   `pnpm cf:infra:check` (`alchemy.md`). Bucket key pair in the prod item (option B, proven:
   infra deploy with `--profile cloudflare-infra`, then the owner's `pnpm cf:r2-keys`).
   Production's files are in the bucket the Worker reads; CORS names `https://<domain>`.
4. **O** The app's deploy fits the factory's shared `ci-deploy` token (`alchemy.md` table; no
   per-project token), and the account's state store bootstrapped
   (`pnpm exec alchemy state bootstrap`).
5. **O** The shared token proven alone on the app's zone, on a throwaway hostname (`alchemy.md`, the
   `env -i` procedure): domain attached, answered, destroyed clean.
6. **O** OAuth client IDs and secrets at hand; list every redirect URI that names the domain.
7. **A** Credentials the new key cannot decrypt read as "reconnect", never an error, on every
   surface (lists, Test buttons, runs), each with a test over a row encrypted under another key
   (only when the encryption key rotates).
8. **A+O** Data rehearsal on a Neon branch of production (only when the move changes the schema or
   converts data):

   ```bash
   neonctl branches create --project-id <neon-project-id> --name move-day-rehearsal \
     --parent <prod-branch>
   (umask 077; printf 'DATABASE_URL=%s\n' \
     "$(neonctl connection-string move-day-rehearsal --project-id <neon-project-id>)" \
     > <dir outside the repo>/.env.rehearsal)     # mode 0600, direct URL, never printed
   ```

   Apply the track's migrations there, run the data steps (the app's cutover/rehearse CLI or a soak
   deploy on it), record counts before and after, 0 failures. Production stays untouched. Delete the
   branch after move day (or keep it for a re-run).
9. **A** Port every change that landed on `main` meanwhile into the track, then (owner OK) merge
   `main` into the track keeping the track's tree (`git merge -s ours origin/main`, a real merge
   commit, never squashed; pushed under the gate lock): the track → `main` PR becomes
   conflict-free. Repeat for any later `main` commit.
10. **O** The soak stage was used for real for a while and the owner signed off; tell users of the
    expected downtime and sign-outs.
    Agent-run soak checks that found things in prata (2026-12-07): a second invited user on the
    real infra (cross-user isolation: other user's URLs, export, owner-only pages; invite email);
    imports at the archive limit built from the owner's own export with fresh ids (sequential ids
    compress best: the worst case under the gzipped upload limit), watching CPU/wall in Workers
    observability (`o11y_telemetry_query`, events lag a few minutes); page RPCs timed for the heavy
    user vs the owner; after-response durations from the app's own log line. Clean up in-app
    (delete all data); the leftover user row is an owner step at cleanup. Ask the owner explicitly
    for each iPhone check by name (prata missed interruption/resume and moved it to move day,
    better while the old host still serves).
11. **A** Check no Vercel-only reader is left on the track (`rg -n "VERCEL_|@vercel/"`), and
    `vercel.json` has `"git": { "deploymentEnabled": false }` (so the merge builds nothing).

## On move day, in order

1. **O** (or **A** with the owner's go) Stop Vercel production: pause the project (or a maintenance
   page) so nothing serves or writes the database; turn Git deployments off; confirm no Vercel cron
   or schedule still fires. Disconnecting the branch alone only stops new deploys. Proven through
   Vercel's API with the Vercel CLI's own token (`vercel login` on the machine; never printed):

   ```bash
   A=~/.local/share/com.vercel.cli/auth.json; [ -f "$A" ] || A=~/.config/com.vercel.cli/auth.json
   T=$(jq -r .token "$A"); P=<prj_… project id>; Q=teamId=<team_… id>
   curl -s -X PATCH -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
     -d '{"gitProviderOptions":{"createDeployments":"disabled"}}' \
     "https://api.vercel.com/v9/projects/$P?$Q" | jq -c '{gitProviderOptions, error}'
   curl -s -X POST -H "Authorization: Bearer $T" "https://api.vercel.com/v1/projects/$P/pause?$Q" \
     -o /dev/null -w '%{http_code}\n'                                    # 200
   curl -s -H "Authorization: Bearer $T" "https://api.vercel.com/v9/projects/$P?$Q" |
     jq -c '{paused, gitProviderOptions, crons: .crons.definitions}'      # true, disabled, []
   unset T
   ```

   The ids: `.vercel/project.json` of a linked checkout (`projectId`, `orgId`).
2. **A** Retake production's read-only stats (whatever the data steps depend on: rows in flight,
   pending jobs, counts the rehearsal recorded).
3. **A/O** Merge the track into `main` (the PR's checks green, reviewed). The push runs `static`,
   `test`, `e2e` and notes that the deploy is off.
4. **O** Restore point:
   `neonctl branches create --project-id <neon-project-id> --name pre-move-<date> --parent <prod-branch>`
   (or a snapshot).
5. **O** Database check, read-only, printing only the host:

   ```bash
   op read "op://provision-prod/<app>-prod/DATABASE_URL" | node -e '
     let t = ""; process.stdin.on("data", c => (t += c)); process.stdin.on("end", () => {
       const v = t.trim(); console.log(URL.canParse(v) ? new URL(v).hostname : "not a URL") })'
   ```

   No `-pooler`; its first label is the endpoint Neon's console lists for `<prod-branch>`.
6. **O** Resend: `provision factory --only resend --on-existing overwrite` (rotates the factory's
   key into the prod item; it deletes the key Vercel used, so only now).
7. **O** GitHub: restrict the `production` Environment to `main` (Vercel also reports deployments
   to an Environment named "Production"; restricting earlier could block it):

   ```bash
   gh api -X PUT repos/<owner>/<repo>/environments/production --input - \
     <<<'{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}'
   gh api -X POST repos/<owner>/<repo>/environments/production/deployment-branch-policies \
     -f name=main -f type=branch                       # both proven on o-o, before the factory
   provision factory --checkout <checkout> --only github --on-existing reuse   # O, passphrase
   gh variable set DEPLOY_PRODUCTION --body true --repo <owner>/<repo>
   ```

   The factory's `github` step writes the shared `ci-deploy` token into the Environment as
   `CLOUDFLARE_API_TOKEN`: the token every project deploys with. Its `--on-existing overwrite`:
   never on a repository whose ruleset differs from the factory's (o-o: not strict, plus `review`).
   It rewrites `main`'s ruleset to require up-to-date branches and may drop the required `review`
   status. To set the token alone (o-o, 2026-12-06):

   ```bash
   op read "op://provision-<factory>/provision/deploy/cloudflare_api_token" |
     gh secret set CLOUDFLARE_API_TOKEN --env production -R <owner>/<repo>
   ```

8. **O** (or **A** with the owner's go) Domain off Vercel, then deploy: remove `<domain>` from the
   Vercel project, delete the apex record pointing at Vercel in the Cloudflare zone (leave every
   other record: mail, `_dmarc`, other hosts). Downtime starts here, so do it right before the
   deploy. Proven through the APIs: Vercel with the CLI's token (`T`, `P`, `Q` set as in step 1),
   the zone with the owner's Alchemy OAuth login (`~/.alchemy/profiles/default/cloudflare.json`,
   scopes include `dns.write`; its `access` token is short-lived, `expires` says until when). The CI
   token (Zone Read + Workers Routes Edit) cannot edit DNS:

   ```bash
   curl -s -X DELETE -H "Authorization: Bearer $T" \
     "https://api.vercel.com/v9/projects/$P/domains/<domain>?$Q" -w ' http=%{http_code}\n'
   curl -s -H "Authorization: Bearer $T" "https://api.vercel.com/v9/projects/$P/domains?$Q" |
     jq -c '[.domains[].name]'                                   # <domain> gone
   unset T

   T=$(jq -r '.values.access' ~/.alchemy/profiles/default/cloudflare.json); Z=<zone id>
   curl -s -H "Authorization: Bearer $T" \
     "https://api.cloudflare.com/client/v4/zones/$Z/dns_records?per_page=100" |
     jq -c '[.result[] | {id, type, name, content}]'             # find the apex CNAME's id
   curl -s -X DELETE -H "Authorization: Bearer $T" \
     "https://api.cloudflare.com/client/v4/zones/$Z/dns_records/<record id>" |
     jq -c '{success, id: .result.id}'
   unset T
   ```

   Then deploy with a **new push to `main`** (any PR's squash merge: the ruleset allows nothing
   else). Never re-run a run from before `DEPLOY_PRODUCTION` was set: a
   re-run keeps its original run's variables, so the deploy job is skipped again (o-o's first
   attempt). `deploy-production` runs `cf:deploy` (migrations, then every Worker; the Web Worker
   gets the custom domain) and `pnpm cf:smoke` (retries ~4-6 min per check while the certificate
   comes up). If only the smoke failed on a slow certificate: `pnpm cf:smoke --url https://<domain>`
   a few minutes later. Check that `deploy-production` actually ran, not skipped (its `if` must read
   explicit results: `ci.md`).

   DNS negative caching: a resolver that asked for `<domain>` between the record's deletion and the
   custom domain's record caches the absence for the zone's SOA negative TTL, up to 30 minutes on
   Cloudflare (o-o: the owner's Mac got NXDOMAIN while public resolvers answered). Judge the domain
   on public resolvers, then flush the local cache or wait:

   ```bash
   for r in cloudflare-dns.com/dns-query dns.google/resolve; do
     curl -s -H 'accept: application/dns-json' "https://$r?name=<domain>&type=A" |
       jq -c '[.Status, [.Answer[]?.data]]'                     # 0 and Cloudflare's addresses
   done
   ```
9. **A** Domain checks: `https://<domain>` serves the Worker; `APP_ORIGIN` is `https://<domain>`
   (`pnpm exec alchemy state read <app>/production/output`); sign-in works there; uploads work
   (bucket CORS); OAuth redirect URIs still match; other hosts (a separate apps origin) unchanged.
10. **A** App data steps, only after the whole deploy finished (every Worker on new code), before
    anyone opens the app's records. o-o's order (proven): `cutover verify` (0 classic rows, CHECKs
    valid) → `cutover hydrate` (184 of 184; an object that holds its session never hydrates again,
    so nobody opens a session first) → reconnects (11) → `cutover arm` →
    `cutover verify --complete`.
11. **O** Reconnects and re-sign-ins: every stored credential under a new key, every user after a
    new `BETTER_AUTH_SECRET`, push devices after a new VAPID pair. Remote MCP servers that need
    OAuth with dynamic client registration fail where the server has none: GitHub's MCP
    (`https://api.githubcopilot.com/mcp/`) refuses DCR, so o-o re-added it as a bearer server with a
    fine-grained GitHub PAT (o-o's Add dialog hid the refusal: a bug, being fixed). Non-expiring
    GitHub OAuth needs a pre-registered OAuth app (a follow-up in o-o).
12. **A** Timers armed (the reconcile or an arm CLI; counts match the rows). Run before the first
    scheduled run, after the reconnects, so no run meets a missing credential. A dry run may only
    list targets: o-o's `cutover arm --dry-run` lists every active target without reading its timer
    (armed ones too, which looked like a reconcile failure on move day); `cutover verify` reads the
    timers and counts the armed ones.
13. **O** GitHub's old values: delete the `production` Environment's per-value secrets and
    variables and the `preview` Environment:

    ```bash
    gh secret list --env production --repo <owner>/<repo>
    gh secret delete <NAME> --env production --repo <owner>/<repo>
    gh api -X DELETE repos/<owner>/<repo>/environments/preview
    ```

14. **A+O** Final checks: the app's verify step (nothing pending, everything armed), then the real
    flows by hand: the largest records, a realtime/voice session, a write, a reload on a phone (an
    installed PWA keeps working on the same origin).

Leave Vercel paused, not deleted, for the rollback window (two weeks in o-o's plan).

### Lessons from prata's move day (2026-12-07, zero downtime, new hostname)

- CI token proof: a deploy that says `Plan: no changes` proves nothing. Local state from an
  earlier run (prata: the owner's first try fell back to `credentials from profile 'default'`)
  already held the Worker. Check the log says `using environment variables`, and if state exists,
  destroy and recreate with the token alone.
- The factory's account id lives at `op://provision-<factory>/provision/cloudflare/account_id`
  (`cloudflare.account_id`), not under `deploy`; confirm it equals the app's account by comparison
  (`[ "$(op read …)" = <id> ] && echo match`) before `DEPLOY_PRODUCTION`. An expired `op` session
  reads as a mismatch: re-sign in first.
- `provision factory --only github --on-existing reuse` creates a strict `main` ruleset
  (PR, required checks up to date): the trigger PR then needs `main` merged in (locally, pushed
  over SSH when workflows differ) before it can merge.
- A required test that flakes on the deploying push skips the deploy, and a re-run keeps the old
  variables: fix flakes before the trigger PR (prata's was a real cross-account race).
- Restore point without `neonctl`: note `clock_timestamp()` on the production branch right before
  merging the trigger (Neon's history restores to it).
- Smoke the exact custom domain: the deploy job refuses a state `web` other than
  `https://<domain>` (one trailing slash stripped), so a dropped domain never smoke-tests
  workers.dev.
- First deploy proof to read in the job log: every `actions/cache` step `skipped`, registry
  install, `Plan: 2 to create`, custom domain reconciled, smoke ok; then DoH on two resolvers.
- Agent-side checks on the new origin with the owner's OTP mail (Gmail): read the code by the
  message's Date after the send, never the newest by query alone (`newer_than` is coarse).

## Rollback

| Problem                                   | Action                                                                                          |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------- |
| A bad Worker version, no DO class change  | `pnpm dlx wrangler versions list --name <worker>`; `pnpm dlx wrangler rollback <version> --name <worker> --message "<why>"` per Worker; then a revert PR (its deploy makes Alchemy's state match) |
| A rollback across a DO migration          | refused by Cloudflare: fix forward, or rehearse the revert on the soak stage and lift that Worker's protection in the revert PR |
| A failed or partial deploy                | rerun the latest `deploy-production`, or merge a fix; never deploy production by hand          |
| Back to Vercel                            | below                                                                                           |

Back to Vercel (the expensive path; decide it early, not after users wrote data):

1. Domain: a production deploy with `domain: null`, or detach in Cloudflare (Worker → Domains);
   the apex record to Vercel again; `<domain>` re-added to the Vercel project (`POST
   /v10/projects/$P/domains` with `{"name":"<domain>"}`; untried on o-o). DNS negative caching
   applies again.
2. Vercel: unpause (`POST /v1/projects/$P/unpause`; untried on o-o) and turn Git deployments back
   on (`gitProviderOptions.createDeployments` `enabled`); Instant Rollback/promote the last Vercel
   production deployment (no build: the `main` that holds `vercel.json`'s
   `deploymentEnabled: false` would build nothing).
3. Data: if the move changed the schema or converted data the old code cannot run on, restore from
   the restore point (writes since are lost); expand-only migrations need nothing.
4. Secrets: Vercel's Resend key was deleted at step 6: put a new one into Vercel's production
   (`vercel env add RESEND_API_KEY production --sensitive`, O). Credentials reconnected under the
   new key need reconnecting again under the old one; users sign in again.
5. GitHub: `gh variable delete DEPLOY_PRODUCTION` so `main` pushes stop deploying to Cloudflare.

## Traps (o-o)

- GitHub Environment names are case-insensitive: Vercel's `Production` IS the `production`
  Environment that holds the deploy secrets. Never delete it; delete only `Preview` and the
  Vercel-era secrets/variables inside `production` (prata P16 review).
- A move to a NEW hostname with additive migrations (prata) needs no outage: merge the track,
  deploy the new origin while Vercel still serves the old one, check it, then pause Vercel and
  rotate Resend (rotating earlier breaks the old app's sign-in mail). Back to Vercel then also
  detaches the new domain so two apps never write one database.
- Blank dev values: a checkout without its 1Password dev item must still serve (`new Resend('')`
  throws and broke every route in prata P16): services tolerate blank keys under `alchemy dev`
  and fail only the feature; deploys keep refusing blanks.

- Cloudflare refuses the custom domain while the apex holds another record: the CNAME goes first,
  so plan the outage window; a maintenance page on Vercel goes with it. Deleting it early widens
  the DNS negative-cache window (up to 30 min).
- A re-run keeps its original run's `vars`: setting `DEPLOY_PRODUCTION` and re-running deploys
  nothing. A new push does.
- `deploy-production`'s `if` without a status function is an implicit `success()` over the whole
  needs chain: with quarantine jobs a push skips, the deploy was skipped while `static`, `test`,
  `e2e` were green (o-o #748; `ci.md`).
- The factory's `github` step with `--on-existing overwrite` rewrites `main`'s ruleset (strict
  up-to-date branches, the `review` status possibly dropped): never on a repository whose ruleset
  differs from the factory's (o-o: not strict, plus `review`); replace a secret alone with
  `gh secret set`.
- A wrong but valid encryption key marks every stored credential unreadable on first load, and
  some stay marked after the key is fixed: check the key in the item before the first page load.
- Timers start empty on a fresh production: anything due between the deploy and the first arm is
  missed; check next run times before starting.
- Rotating Resend early breaks Vercel's sign-in mail; restricting the GitHub Environment early can
  block Vercel's deployment reports.
- A shell exporting an item's key (even empty) overrides the field: `cf:deploy` refuses it.
- The deploy token's permissions were a guess until proven alone (o-o needed only Zone Read +
  Workers Routes Edit for the domain; the whole account list then deployed production; the shared
  `ci-deploy` holds the same groups over all zones).
- Minting an account API token (the R2 key pair, option B) fails Unauthorized under a Cloudflare
  OAuth login: use an API-token Alchemy profile (`--profile cloudflare-infra`; `alchemy.md`).
