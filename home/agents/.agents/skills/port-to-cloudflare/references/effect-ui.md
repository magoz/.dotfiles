# React → Effect UI, page by page

The client is an Effect UI SPA and PWA (`effect/ui`, `effect/ui/html`, `effect/ui/kit`, in `effect`
from 4.2.0): an Elm-architecture program per component, Schemas for props, Model, messages and
events, effects as Commands, Subscriptions, Mounts and Queries, services through Layers, tests as
Story/Scene/Play in Node. Read before writing client code:

1. Effect UI's guide: `node_modules/effect/ai-docs/src/90_ui/index.md` and each topic it links; the
   source (`node_modules/effect/src/ui/`) when the guide is silent. Never guess an API.
2. o-o ADR 0057 (architecture as built, perf rules, product decisions), `$OO/src/app/AGENTS.md`
   (layout, conventions, kit, tests, DevTools), `$OO/patterns/COMPONENT_AUTHORING.md`,
   `$OO/patterns/EFFECT_RPCS.md`, `$OO/docs/upstream.md` (bugs worked around).
3. The Todos recipe end to end: `$OO/src/domain/TodoRpcs.ts`, `$OO/src/server/todos/`,
   `$OO/src/app/todos/` (service, components, `testing/TodosHarness.ts`), `$OO/src/app/pages/todos/`.

## Layout (o-o ADR 0044's server half kept, 0057's client half)

```
src/domain/        wire contract: Schemas, TaggedErrors, RpcGroups; imports effect only
src/app/main.ts    entry: Router, RPC client, storage, time zone (platform Layers only)
src/app/App.ts     root: route, auth, theme;  routes.ts (AppRoute);  Pages.ts (lazy pages)
src/app/pages/     one lazy page per route, folders mirror the URL
src/app/<feature>/ services/ (client service), components/
src/app/kit/       styled pieces over effect/ui/kit;  components/ shared app pieces
src/app/queries/   queries and Query.Tags (tags.ts)
src/server/, src/lib/   server only; *.server.ts never reaches the browser
```

The client boundary is a build failure, not a review comment: a Vite plugin
(`$OO/platform/vite/client-boundary.ts`) and a lint override refuse `src/server/**`, `src/lib/**`,
`*.server.*` from `src/app/**`. Server files kebab-case; `src/app/` and `src/domain/` PascalCase
with relative `.ts` imports and `#domain/*`, `#queries/*`, `#components/*`.

## Mapping

| React / Next                                     | Effect UI                                                                 |
| ------------------------------------------------ | ------------------------------------------------------------------------- |
| `page.tsx` (server component reading data)       | lazy page in `Pages.ts` + queries over the feature's client service       |
| `layout.tsx`, route groups, `(tabs)`             | components in `App.ts`/shell; routes in `routes.ts`                       |
| `loading.tsx`, `<Suspense>`                      | a fallback marked `data-lazy-fallback`; `queryView` Loading/Failed/Shown  |
| `error.tsx`, `global-error.tsx`                  | the query's Failed branch (`QueryFailure`), the lazy page's Failure       |
| `useState`, `useReducer`                         | Model + messages (past-tense facts) + `update`                            |
| `useEffect` fetch, SWR                           | a Query (`Query.Service` captures the service)                            |
| `useEffect` listeners, timers, sockets           | Subscription (streams) or Mount (DOM); time from `Clock`, not `Date.now()` |
| server action + `revalidatePath`/`router.refresh` | Command calling the service; `invalidates: [Tag]`; `optimistic`          |
| `useOptimistic`, ordered saves on change         | `optimistic`; a `queue` Command                                           |
| Context providers                                | Layers; `<Name>NoDeps` + `<Name>` with `Component.provide(...)`           |
| `redirect`, `useRouter`, `notFound`              | client navigation through the Router; RPCs never redirect                 |
| `nuqs`, search params                            | the route's Schema (`AppRoute`)                                           |
| shadcn / Base UI / Radix                         | `src/app/kit/` over `effect/ui/kit` (ARIA, focus, keys from ui-kit)        |
| `cn()` + Tailwind                                | same `cn` (`tailwind-merge`); overrides via `className`, never `.class()` |
| `lucide-react`                                   | CSS-mask icons (`kit/Icon.ts`)                                            |
| `sonner`                                         | kit `Toasts` + `addToast`                                                 |
| `next-themes`                                    | theme in the root Model, applied through `head` (`theme/Theme.ts`)        |
| `next/image`, `next/font`                        | plain `<img>` with sizes; self-hosted font CSS                            |
| React Email                                      | static HTML from a snapshot test (server side)                            |
| React Testing Library, jsdom component tests     | Story (`update`), Scene (view), Play (flows over `layerMemory`)           |

A feature's client service (`<feature>/services/<Feature>.ts`, a `Context.Service`) has `layerRpc`
over the one RPC client (`src/app/rpc/AppRpcClient.ts`, `/api/rpc`) and `layerMemory` for tests;
components never name RPC. A Command lives in the file of the component that runs it and returns
that component's message. Keys on every list child. Pages are `Component.lazy`; nothing imports a
page statically; feature providers mount where the feature shows, so `/login` and the entry chunk
stay small (a shell query feeds the sidebar). A page chunk that fails to load after a deploy reloads
once per build.

Rebuild behaviour, never translate JSX line by line (`$OO/src/app/AGENTS.md`, NO REACT).

## Page by page, with parity screenshots

Order: login and shell first (they unblock every e2e), then pages by traffic, the heaviest
(streaming, realtime) last. For each page, one PR:

1. Contract and handlers exist (Phase 2); write the client service, queries, Commands, page.
2. Story/Scene/Play tests; one `e2e/ui/` spec for the feature's main flow (role/text selectors).
3. Parity: same data in both apps (old: `main` under `pnpm dev`, or production read-only; new: the
   track under `pnpm dev`). With `agent-browser` (`agent-browser skills get core` first; sign-in as
   in `$OO/.agents/skills/verify-app/SKILL.md` §4):

   ```bash
   export AGENT_BROWSER_SESSION="$(agent-browser session id --scope worktree --prefix parity)"
   shoot() {  # $1 = old|new, $2 = that app's origin
     agent-browser open "$2/<path>"
     agent-browser set viewport 1440 900; agent-browser screenshot "$run/<page>-$1-desktop.png"
     agent-browser set viewport 390 844;  agent-browser screenshot "$run/<page>-$1-phone.png"
   }
   shoot old "$old_url"; shoot new "$new_url"
   # then both again in the other colour scheme; check `agent-browser errors` and `console`
   ```

   Signing in to a deployed app (owner's OK): Better Auth stores OTPs hashed (`storeOTP:
   'hashed'`), so the database cannot give the code. Request it on `/login` with `agent-browser`,
   read it from the owner's mail with o-o's read-only Gmail tool (`tools["o-o"].gmail`,
   `list_messages` `newer_than:1h`, then `get_message` `minimal` snippet), type it, then
   `agent-browser state save` (0600, deleted after). Talk/voice in headless Chrome:
   `--args "--use-fake-ui-for-media-stream,--use-fake-device-for-media-stream"` (proven on prata
   2026-12-06: a real GPT-Live turn and finish). Watches on `vercel` output: it writes to stderr.

   Put the pairs in the PR body; every difference is fixed or listed as a product decision for the
   owner (then recorded in the ADR's "Product decisions", as o-o ADR 0057 lists them).
4. Check desktop and phone, light and dark, keyboard focus, touch targets (44 px), reduced motion.

## Performance rules that came from measurement (o-o ADR 0057)

- Long lists through ui-kit `VirtualList`; streaming rows with `contain: layout paint style` and an
  opaque scroller background.
- Batch streams before `update` (~32 ms), never one message per event.
- Keep heavy values opaque in the Model (DevTools encodes the Model on every update in dev).
- Measure first loads before growing the entry chunk (`$OO/bench/measure/measure-spa.mjs`).
- o-o's outcome: initial JS on `/login` −59 %, Worker modules 650 → 321, lockfile packages
  1435 → 857, cold start ~383 → ~290 ms.

## PWA

- Manifest: a Worker route or static file; icons as static assets.
- Service worker: register from a shell service (`$OO/src/app/shell/services/PushDevice.ts`
  registers `/sw.js` with `scope: '/'`, `updateViaCache: 'none'`). Never cache `/api/*`, the RPC or
  streams. With `assets_navigation_prefers_asset_serving` (compatibility date ≥ 2025-04-01) a
  navigation is served `index.html` without the Worker unless its path is in `runWorkerFirst`
  ([SPA routing](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/)).
- Platform routing traps (prata P8 review): static assets' default `html_handling`
  (`auto-trailing-slash`) answers `/index.html` with a 307 to `/`, so a service worker that
  precaches `/index.html` and refuses redirects never installs: precache `/`; a script
  (non-navigation) request to an SPA path is not served the SPA, it reaches the Worker (404), so a
  stale-chunk probe must request `/`, not `location.href`. Node fakes of these fetches must mirror
  Cloudflare, and the service worker is proven on a production build under workerd.
- Fonts: `next/font` gave a metric-adjusted fallback and a preload; a Fontsource import alone
  (`font-display: swap`) shifts layout: add a `size-adjust`ed fallback `@font-face` and preload.
  Serve Google's exact font files, not Fontsource's rebuild: same version and advances, but an
  extra `prep` table makes Chromium on FreeType without subpixel positioning (Android, headless)
  round widths differently and wrapped a label that fit by 3/64 px (prata font-parity PR); pin the
  files' sha256 in a test.
- Replacing an installed app's worker: keep the script path and scope; the new script deletes the
  old app's caches on `activate` (by its cache-name prefix) and never serves the old app's shell. The
  origin must stay the same for installs to survive (move the domain, never the app).

## DevTools

Under `pnpm dev` the Effect UI DevTools overlay and its MCP server (port in
`.effect-ui-devtools-port`) read and drive the Model; `dispatch` runs real Commands, `show_entry`
pauses the page until `resume` (`$OO/.agents/skills/verify-app/SKILL.md` §5b).

Traps (where o-o hit them): `Effect.serviceOption` defaults that silently fall back
(`silent-fallback`); a Tailwind override appended with `.class()` loses to stylesheet order
(`unmerged-override`); ui-kit overlays portal inside the host, not `body` (host `focus-within`
sees them); TestHost records Mounts without running them (DOM behaviour needs a `*.dom.test.ts` or
e2e); two Commands' fibers start in no promised order (order sends explicitly). Next refetched
dynamic pages on every navigation, so `revalidatePath` lists are narrower than a Query cache
needs: refetch a page's queries on entry and invalidate tags wider than the old revalidations
(prata found three gaps). A Command's `invalidates` runs on every exit of a started run, interrupted
ones included, and invalidating a watched query refetches it: a write made uninterruptible so it
finishes after leaving the page (as Next's actions did) lands on the next page's watched queries;
leave out tags whose queries are re-read on entry anyway (prata P12).
