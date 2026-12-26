# Alchemy owns Cloudflare

Alchemy v2 (beta, Effect-native: `alchemy`, `@alchemy.run/cloudflare`, `@alchemy.run/1password`)
declares every Cloudflare resource the app uses; a hand step needs a named exception in an ADR
first (o-o ADR 0072). Reference: `$OO/platform/cloudflare/stack.ts`, `$OO/alchemy.run.ts`.

## The stack

`Alchemy.Stack('<app>', { providers, state, secrets }, program)`:

- `providers: Cloudflare.providers()`.
- `state`: `Cloudflare.state()` for deploys (the account's State Store: a Worker
  `alchemy-state-store`, its token and key in the account's Secrets Store; CI and laptops see the
  same stages) and `Alchemy.localState()` under `alchemy dev` (`.alchemy/state`, per checkout, no
  credentials needed). Switch on `Alchemy.ALCHEMY_DEV` (o-o `stateStore`).
- `secrets: ({ stage, alchemyContext }) => …` chooses the source per stage (`stageSecrets`,
  `$OO/platform/cloudflare/one-password.ts`; o-o ADR 0071):

  | Run                       | Source                                                                |
  | ------------------------- | --------------------------------------------------------------------- |
  | `alchemy dev` (`pnpm dev`) | `.env.local` over the shell (`Secrets.DotEnv`); never 1Password      |
  | e2e under `alchemy dev`   | the shell only (Playwright sets the values)                           |
  | soak stage deploy         | the env file `cf:deploy` hands over as environment; the shell only    |
  | `production`              | `OnePassword.SecretReferences` (`op://provision-prod/<app>-prod/<KEY>`) under the shell |
  | any other stage           | refused before the state store or any provider is built (no previews) |
  | Alchemy's placeholder stage | providers only (`alchemy profile`, `alchemy state`); the program refuses it |

  A field the item lacks fails the whole deploy before anything applies. A new value: field in the
  item first, then its name in `productionFields`. An empty field binds as `''`: required values
  refuse blank (`$OO/platform/cloudflare/required-values.ts`). A key exported in the shell would
  override its field: `cf:deploy` refuses that, empty exports included.

- Program: read `Config` values (secrets bound as `secret_text`, plain values as `plain_text`), then
  declare Workers (`Cloudflare.Worker`, or `Cloudflare.Website.Vite` for the SPA Worker), DO
  namespaces (`Cloudflare.DurableObject('<Class>')`, `{ scriptName }` to bind another script's),
  `Cloudflare.WorkerEntrypoint(worker, '<Entrypoint>')` service bindings, Hyperdrive (`Database`,
  `$OO/platform/cloudflare/database.ts`), `crons`, `placement`, and return the stage's outputs
  (`{ web: web.url }`). Read them with `pnpm exec alchemy state read <app>/<stage>/output`.
- The SPA Worker: `assets: { notFoundHandling: 'single-page-application', runWorkerFirst: [...] }`.
  Navigation requests (`Sec-Fetch-Mode: navigate`) get the SPA without running the Worker unless the
  path is in `runWorkerFirst`, so list every server path (`/api/*`, `/mcp`, OAuth callbacks,
  `/.well-known/*`, the manifest if generated)
  ([SPA routing](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/)).
- `APP_ORIGIN`: `Cloudflare.Worker.URL` (the custom domain on production, `workers.dev` elsewhere);
  under Portless the Portless URL.

Under `alchemy dev` `.env.local` wins over the shell, so a local proof against a stub sends the
real keys to it (prata P10/P12 needed a key-swapping proxy): prove against stubs with the e2e
stage (`alchemy dev --stage e2e`, shell values only), never `pnpm dev`'s.

## Static assets served through the Worker (lesson from prata #54)

- Alchemy's deploy upload (`Website.Vite`, `src/Workers/Assets.ts` `getContentType`) types files
  from a fixed extension table; a type it lacks (e.g. `.zip`) is stored and served as
  `application/octet-stream`. `alchemy dev`/e2e (local runtime, `mime`) give the real type, so a
  route that checks `content-type` passes e2e and fails in production.
- A Worker route reading a file through `env.ASSETS` should validate the bytes (e.g. a zip's
  `PK\x03\x04`), set its own `content-type`, and treat the SPA's `index.html` fallback as missing.
- Put such files under a Worker-first path (`/api/*`) so they are never served without the route,
  and prove the direct path 404s in e2e.

## Stages

- `production`: from `main` only, by CI (`cf:deploy` refuses anything but a clean `main` at
  `origin/main`), with the custom domain on the Web Worker.
- Soak stages (o-o: `rt-ui`): from an env file, by hand, on a durable Neon branch (from production
  or a baseline, no expiry). Never a `provision` lease database (`cf:deploy` asks Neon and refuses
  `agent/…` or expiring branches; `--allow-lease-database` only for a throwaway stage).
- Local: `alchemy dev` stages per checkout; e2e stages (`e2e`, `e2e-prebuilt`) apart from dev's.
- Destroy: `pnpm exec alchemy destroy --stage <s>` from a checkout whose Alchemy reads that state
  (store v9 needs beta.88+; a stage deployed with local state moves once with `cf:state-copy`,
  `$OO/cli/cloudflare-state-copy/`: physical names carry an instance id kept only in state).
  A destroy builds only providers, state and secret providers, never the stack program
  (`buildWithoutProgram`, beta.88), so it needs no stage values, only Cloudflare credentials.
- Web Worker `limits: { cpuMs: 300_000 }` (Workers Paid; prata #31): Cloudflare's default is 30 s
  CPU, Vercel allowed 300 s. A whole-history projection grows with the learner's history (prata
  soak: 864 imported conversations → 10.4 s CPU on one RPC); billed only when used.
- `cf:deploy` refuses, for every stage, a database URL that names another host than its hostname:
  `host`/`hostaddr`/`options` in the query, several hosts (`,` after the last `@`, also `%2C`), a
  malformed percent escape. A soak check that compares hostnames is only proof without these.

## State store bootstrap (owner, once per account)

```sh
pnpm exec alchemy state bootstrap        # from a checkout, with the owner's Alchemy profile
pnpm exec alchemy profile edit           # if it 403s on the Secrets Store: add secrets-store.read/write
```

Every checkout and workflow that reaches the store moves Alchemy versions together (o-o: beta.88
moved the store to v9 and older Alchemy refuses it; the React track had to bump).

## Protected Durable Objects (production only)

A deploy that drops or renames a DO class uploads a `deleted_classes` migration: every object of
that class is gone. o-o deploys DO-hosting Workers under `Alchemy.RemovalPolicy.protect()` on
`production` only (`$OO/platform/cloudflare/durable-object-protection.ts`; o-o ADR 0072
"Production's Durable Objects"):

- Refused: a class dropped or renamed without `renamedFrom` → `ProtectedDurableObjectClassDeletion`
  at that Worker, during apply, so the deploy is partial (migrations ran; Workers it binds are new;
  the refused one and those after it old). Recover: restore the class in a PR, merge, redeploy.
- Refused at plan: replacing/deleting a protected Worker or what it declares (a container app),
  `alchemy destroy` → `ProtectedResource`.
- Allowed: new classes, `transferredFrom: '<Worker>'` moves, `renamedFrom`, a class emptied first.
- Deleting a class on purpose: rehearse on the soak stage (unprotected), then lift that Worker's
  protection in the same PR as the removal, restore it in the next.
- `transferredFrom` deploys may fail once with `DurableObjectTransferRequired` (Alchemy issue 3851):
  rerun the same deploy.
- Protection lives in code: a revert past it, `wrangler rollback` and `alchemy unsafe nuke` bypass it.

## Shared resources: the infra stack (R2 and anything several stages share)

Stages share buckets, so the app stack binds them with `Cloudflare.R2.Bucket.lookup({ name })` and
never owns them (a stage that adopted a bucket would delete it on destroy). A separate stack
`<app>-infra`, one stage `infra`, owns them under `RemovalPolicy.protect()`, deployed only by the
owner's own login, never CI (`$OO/platform/cloudflare/infra/stack.ts`, `files-buckets.ts`).

Adopting live buckets: `alchemy plan` shows an adoption as an update with no changes whatever the
bucket holds, so it proves nothing. Declare the exact live settings (CORS, lifecycle, `r2.dev`,
domains, locks), then:

```sh
pnpm cf:infra:check     # GETs every live setting, compares as Alchemy's reconcile would; must match
pnpm exec alchemy deploy platform/cloudflare/infra/stack.ts --stage infra
pnpm cf:infra:check     # again: still matching
```

Adoption alone ran under the owner's OAuth login; once the stack also mints a token (below), every
infra deploy needs the API-token profile (`--profile <name>`).

(`$OO/cli/cloudflare-infra-check/`.) e2e binds Alchemy's local bucket instead, never a shared one.

R2 S3 key pair (presigned links need `R2_ACCESS_KEY_ID`/`R2_SECRET_ACCESS_KEY`): Alchemy's
`R2.S3Credentials` in the app stack would mint an account API token on every deploy, so CI's token
would need "Account API Tokens Write". Options:

- A: a bucket-scoped token made by hand (dashboard → R2 → Manage API tokens → Object Read & Write
  on that bucket only), both fields into the prod item; rotated by hand. (o-o ADR 0072 exception.)
- B (o-o's choice, proven 2026-12-06): the infra stack mints the bucket-scoped token
  (`$OO/platform/cloudflare/infra/files-s3-token.ts`: R2 derives the pair from any API token, the
  access key id = the token id, the secret = SHA-256 hex of its value), deployed by the owner with
  an **API-token** Alchemy profile: a Cloudflare OAuth login (Alchemy's `default` profile) is
  refused minting with Unauthorized, whatever its scope list says. Then the owner, `op` signed in
  as themselves (no `OP_SERVICE_ACCOUNT_TOKEN`), copies the pair into the item with a CLI
  (`$OO/cli/cloudflare-r2-keys/`, o-o #744/#745):

  ```sh
  pnpm exec alchemy plan   platform/cloudflare/infra/stack.ts --stage infra --profile cloudflare-infra
  pnpm cf:infra:check
  pnpm exec alchemy deploy platform/cloudflare/infra/stack.ts --stage infra --profile cloudflare-infra
  eval "$(op signin)"
  pnpm cf:r2-keys --dry-run && pnpm cf:r2-keys   # ends with the presigned GET/PUT/DELETE check OK
  ```

  The plan must show only the token's create, the buckets `noop`. `op item edit` run from Node
  ignores a template on stdin (Node's pipe is a socketpair) and exits 0 having edited nothing: pass
  `--template <file>` (0600, under `XDG_RUNTIME_DIR`, removed after) and check the item's version
  moved. o-o ADR 0072 has the rotation (a new logical id, both live, then the old dropped).

## Production domain

`domain: { name: '<apex>', zoneName: '<zone>' }` on the production Web Worker only
(`productionDomain`): Alchemy attaches it with its DNS record and certificate; the Worker URL and
`APP_ORIGIN` become `https://<apex>`. Cloudflare refuses while the hostname holds another record
(Vercel's CNAME): delete it first, which starts the outage window (`move-day.md`). Rolling back:
deploy with `domain: null`, or detach in the dashboard (Worker → Domains); dropping `domain` alone
leaves the attachment.

## CI's API token: the factory's shared `ci-deploy`

One Cloudflare deploy token for every project, not one per project (owner, 2026-12-06): the
factory's `ci-deploy`, in the factory item (vault `provision-<factory>`, item `provision`, section
`deploy`, field `cloudflare_api_token`; never print it). `provision factory --only
github` writes it into the project's `production` Environment as `CLOUDFLARE_API_TOKEN`. A port
makes no token of its own: its deploy must fit the shared token's permissions, and a port that
needs another group changes the shared token for every project (the owner's call). Its scope: the
account; zone resources: all zones in the account.

| Scope      | Permission               | For                                                                    |
| ---------- | ------------------------ | ---------------------------------------------------------------------- |
| Account    | Workers Scripts: Edit    | Workers, versions, DO classes, state store Worker, `wrangler rollback` |
| Account    | Hyperdrive: Edit         | the stage's Hyperdrive                                                 |
| Account    | Secrets Store: Edit      | the state store's token and key                                        |
| Account    | Account Settings: Read   | account lookups                                                        |
| Account    | Workers R2 Storage: Read | bucket lookups                                                         |
| Account    | Containers: Edit         | Cloudflare Containers                                                  |
| Account    | Browser Run: Edit        | a `BROWSER` binding                                                    |
| Account    | Workers Tail: Read       | `alchemy logs --tail`                                                  |
| Account    | Workers KV Storage: Edit | a `KV.Namespace` (added 2026-12-26 for magoz.com)                      |
| Zone (all) | Zone: Read               | the zone's lookup                                                      |
| Zone (all) | Workers Routes: Edit     | the custom domain                                                      |

o-o's production deploys with it (run 47698932928, smoke ok). Proven on 2026-12-06 with o-o's
earlier per-project token alone (same groups, one zone): Zone Read + Workers Routes Edit attach a
custom domain; DNS Edit and SSL Edit are not needed; the full list then deployed production. The
token cannot edit DNS, so move day's apex-record deletion takes another credential (`move-day.md`
step 8). A permission list read from code is a guess (review category `untried-permission`): prove
the shared token alone on the app's own zone before move day, on a throwaway hostname
(`$OO/platform/cloudflare/ci-domain-check/stack.ts`: one Worker, `workersDev: false`, the domain,
local state only, refuses any stage but `ci-check`):

```sh
CI_TOKEN=$(op read "op://provision-<factory>/provision/deploy/cloudflare_api_token") # not printed
alone() {                                # only the token: no profile login, no other CLOUDFLARE_*
  env -i HOME="$HOME" PATH="$PATH" XDG_RUNTIME_DIR="$XDG_RUNTIME_DIR" \
    DBUS_SESSION_BUS_ADDRESS="$DBUS_SESSION_BUS_ADDRESS" \
    CLOUDFLARE_ACCOUNT_ID=<account id> CLOUDFLARE_API_TOKEN="$CI_TOKEN" "$@"
}
alone pnpm exec alchemy deploy platform/cloudflare/ci-domain-check/stack.ts --stage ci-check --yes
curl -s https://<app>-ci-check.<zone>     # answers within seconds to minutes (TLS)
alone pnpm exec alchemy destroy platform/cloudflare/ci-domain-check/stack.ts --stage ci-check --yes
unset CI_TOKEN; unset -f alone
```

After the destroy: no `<app>-ci-check` DNS record, no check Worker. Lost local state before the
destroy: delete the Worker in the dashboard (detaches the domain). Add a permission group only for
a 403 that names it, and record it. `env -i` must keep `XDG_RUNTIME_DIR` and
`DBUS_SESSION_BUS_ADDRESS`: something in the toolchain talks to the user's systemd bus, so the run
needs them (proven on o-o; `TERM=dumb` keeps the output plain). o-o's check: the hostname answered
within ~10 s, the destroy left 0 DNS records and no Worker.

The Environment holds the shared token from the factory's `github` step (`move-day.md` step 7). That
step's `--on-existing overwrite`: never on a repository whose ruleset differs from the factory's
(o-o: not strict, plus `review`). It rewrites `main`'s ruleset to require up-to-date branches and
may drop the required `review` status. Set the secret alone instead:

```sh
op read "op://provision-<factory>/provision/deploy/cloudflare_api_token" |
  gh secret set CLOUDFLARE_API_TOKEN --env production -R <owner>/<repo>
```

## Hyperdrive and Neon

- Hyperdrive's origin and migrations use Neon's direct URL (no `-pooler`); `cf:deploy` refuses a
  pooled one. One field (`DATABASE_URL`) feeds both `DATABASE_URL` and `DATABASE_URL_UNPOOLED`.
- Place DB-heavy Workers in the Neon region (`placement: { region: 'aws:eu-central-1' }`).
- e2e binds one local Hyperdrive per worker database (`HYPERDRIVE_E2E_<n>`), chosen per request.
- Drivers on Workers: Hyperdrive supports `pg` and Postgres.js with `nodejs_compat`
  ([Connect to PostgreSQL](https://developers.cloudflare.com/hyperdrive/configuration/connect-to-postgres/));
  o-o uses Drizzle's own driver over `cloudflare:sockets` (o-o ADR 0043), one pool per request,
  `verify-full` TLS.
- Drizzle's Cloudflare `createPool` throws on `channel_binding=require`, which every Neon URL
  carries: connect through Hyperdrive's connection string or strip it (prata M1 review).

## Day to day

- Logs: `pnpm exec alchemy logs --stage <s> --tail [--resource Web]`.
- Size: `pnpm check:worker-size` (Alchemy's deploy build, 64 MiB uncompressed limit; o-o budget 60,
  warning 56; `$OO/cli/worker-size/`). Every deploy runs it first.
- Rollback a Worker:
  `pnpm dlx wrangler versions list --name <worker>` then
  `pnpm dlx wrangler rollback <version> --name <worker> --message "<why>"` (refused across a DO
  migration), then a revert PR so Alchemy's state matches what runs. Migrations never roll back:
  keep them expand-contract.
- A failed deploy can be partial (Alchemy deploys each Worker after what it binds): rerun the
  latest `deploy-production` or merge a fix.
- A busy DO keeps its old code until idle; a version bump teaches each side the previous protocol.
- `DEPLOY_NONCE`-style optional plain value forces a new version when code is unchanged.
