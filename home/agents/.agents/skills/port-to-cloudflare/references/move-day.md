# Move day: Vercel → Cloudflare

Generic checklist from o-o's (`$OO/plans/native-session-runtime.md`, "Move day";
`$OO/plans/ci-deploy-setup.md`). Write the app's own copy into its plan with real names, owners
and counts, and walk it with the owner. **O** = the owner does it (credentials, dashboards,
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
   `pnpm cf:infra:check` (`alchemy.md`). Bucket key pair in the prod item. Production's files are
   in the bucket the Worker reads; CORS names `https://<domain>`.
4. **O** CI token created (`alchemy.md` table, with an expiry) and the account's state store
   bootstrapped (`pnpm exec alchemy state bootstrap`).
5. **O** CI token proven alone on a throwaway hostname (`alchemy.md`, the `env -i` procedure):
   domain attached, answered, destroyed clean.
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
11. **A** Check no Vercel-only reader is left on the track (`rg -n "VERCEL_|@vercel/"`), and
    `vercel.json` has `"git": { "deploymentEnabled": false }` (so the merge builds nothing).

## On move day, in order

1. **O** Stop Vercel production: pause the project (or a maintenance page) so nothing serves or
   writes the database; Project → Settings → Git: turn deployments off; confirm no Vercel cron or
   schedule still fires. Disconnecting the branch alone only stops new deploys.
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
   gh api -X PUT repos/<owner>/<repo>/environments/production \
     -F 'deployment_branch_policy[protected_branches]=false' \
     -F 'deployment_branch_policy[custom_branch_policies]=true'
   gh api -X POST repos/<owner>/<repo>/environments/production/deployment-branch-policies -f name=main
   provision factory --checkout <checkout> --only github      # secrets + ruleset (O, passphrase)
   gh variable set DEPLOY_PRODUCTION --body true --repo <owner>/<repo>
   ```

8. **O** Domain off Vercel, then deploy: remove `<domain>` from the Vercel project (Settings →
   Domains), delete the apex record pointing at Vercel in the Cloudflare zone (leave every other
   record: mail, `_dmarc`, other hosts). Downtime starts here. Then rerun the latest `main` push's
   `verify` run (or push again):

   ```bash
   id=$(gh run list --workflow verify.yml --branch main --event push -L 1 \
     --json databaseId -q '.[0].databaseId')
   gh run rerun "$id" && gh run watch "$id"
   ```

   `deploy-production` runs `cf:deploy` (migrations, then every Worker; the Web Worker gets the
   custom domain) and `pnpm cf:smoke` (retries ~4-6 min per check while the certificate comes up).
   If only the smoke failed on a slow certificate: `pnpm cf:smoke --url https://<domain>` a few
   minutes later.
9. **A** Domain checks: `https://<domain>` serves the Worker; `APP_ORIGIN` is `https://<domain>`
   (`pnpm exec alchemy state read <app>/production/output`); sign-in works there; uploads work
   (bucket CORS); OAuth redirect URIs still match; other hosts (a separate apps origin) unchanged.
10. **A** App data steps, only after the whole deploy finished (every Worker on new code).
11. **O** Reconnects and re-sign-ins: every stored credential under a new key, every user after a
    new `BETTER_AUTH_SECRET`, push devices after a new VAPID pair.
12. **A** Timers armed (the reconcile or an arm CLI; counts match the rows). Run before the first
    scheduled run, after the reconnects, so no run meets a missing credential.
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

## Rollback

| Problem                                   | Action                                                                                          |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------- |
| A bad Worker version, no DO class change  | `pnpm dlx wrangler versions list --name <worker>`; `pnpm dlx wrangler rollback <version> --name <worker> --message "<why>"` per Worker; then a revert PR (its deploy makes Alchemy's state match) |
| A rollback across a DO migration          | refused by Cloudflare: fix forward, or rehearse the revert on the soak stage and lift that Worker's protection in the revert PR |
| A failed or partial deploy                | rerun the latest `deploy-production`, or merge a fix; never deploy production by hand          |
| Back to Vercel                            | below                                                                                           |

Back to Vercel (the expensive path; decide it early, not after users wrote data):

1. Domain: a production deploy with `domain: null`, or detach in Cloudflare (Worker → Domains);
   the apex record to Vercel again; `<domain>` re-added to the Vercel project.
2. Vercel: unpause; Instant Rollback/promote the last Vercel production deployment (no build: the
   `main` that holds `vercel.json`'s `deploymentEnabled: false` would build nothing).
3. Data: if the move changed the schema or converted data the old code cannot run on, restore from
   the restore point (writes since are lost); expand-only migrations need nothing.
4. Secrets: Vercel's Resend key was deleted at step 6: put a new one into Vercel's production
   (`vercel env add RESEND_API_KEY production --sensitive`, O). Credentials reconnected under the
   new key need reconnecting again under the old one; users sign in again.
5. GitHub: `gh variable delete DEPLOY_PRODUCTION` so `main` pushes stop deploying to Cloudflare.

## Traps (o-o)

- Cloudflare refuses the custom domain while the apex holds another record: the CNAME goes first,
  so plan the outage window; a maintenance page on Vercel goes with it.
- A wrong but valid encryption key marks every stored credential unreadable on first load, and
  some stay marked after the key is fixed: check the key in the item before the first page load.
- Timers start empty on a fresh production: anything due between the deploy and the first arm is
  missed; check next run times before starting.
- Rotating Resend early breaks Vercel's sign-in mail; restricting the GitHub Environment early can
  block Vercel's deployment reports.
- A shell exporting an item's key (even empty) overrides the field: `cf:deploy` refuses it.
- The CI token's permissions were a guess until proven alone (o-o needed only Zone Read + Workers
  Routes Edit for the domain).
