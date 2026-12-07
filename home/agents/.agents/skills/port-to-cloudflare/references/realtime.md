# Realtime on Workers: WebSockets, voice, audio, token minting

The heavy part of a voice app's port. Decide the topology first; most of the cost and risk follows
from it. Facts below are cited to Cloudflare's docs (checked 2026-12-06); re-check limits before
relying on a number.

## 1. Pick the topology per stream

| Topology                                       | Use when                                                     | o-o / prata                                   |
| ---------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------- |
| A. Browser → provider, server mints a token    | The provider accepts short-lived client tokens               | prata Live (GPT-Live, Gemini via AI Gateway); o-o dictation |
| B. Browser ↔ a DO (WebSocket server)           | App state per entity: live fan-out, ordered writes, presence | o-o `SessionObject`, `BrowserHub`             |
| C. Browser ↔ Worker/DO ↔ provider (proxy)      | No client tokens, or audio must be read or kept server-side  | none (avoid for audio)                        |
| D. HTTP streaming (NDJSON) from a route        | One-way server → browser streams                             | o-o run events; prata `/api/meaning`          |

Default to A for provider audio and D for one-way text. Choose B only for state the app owns. C is
the expensive one:

- An outgoing WebSocket (DO → provider) never hibernates: "Hibernation is only supported when a
  Durable Object acts as a WebSocket server. Outgoing WebSockets do not hibernate"
  ([DO WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)),
  so the object bills wall-clock duration for the whole call; `accept()` (not
  `acceptWebSocket`) also bills the whole connection
  ([DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)).
- Runtime updates give existing requests and WebSockets "up to 20 minutes to finish"
  ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/)), and every deploy
  restarts objects: a long call through the edge must survive a reconnect.
- 128 MB per isolate, shared by objects of a class on one machine; CPU 30 s per invocation by
  default, reset by each incoming message, configurable up to 5 min
  ([DO limits](https://developers.cloudflare.com/durable-objects/platform/limits/)).
- An extra hop adds latency to every audio frame.

## 2. A: token minting on a Worker (prata's path, o-o's dictation)

The Worker never sees audio. It authenticates the user, checks limits and spend, builds the
server-owned parts (instructions, tools, model), mints a short-lived provider token with the server
credential, and returns all of it. The browser opens the provider socket with the token.

- Shape: an RPC in the feature's group (`StartConversation` → `{ token, expiresAt, model, url,
  instructions, … }`) or, if it must be plain HTTP, a `lazyRoute`. Typed refusals (limit reached,
  voice not available) as `Schema.TaggedError`s. o-o: `$OO/src/server/sessions/voice/dictation-token/`,
  `$OO/src/lib/services/voice/gateway-dictation-token.ts`; the client side
  `$OO/src/app/sessions/voice/services/TranscriptionStream.ts` (loads the SDK on first use, so it
  stays out of the page chunk).
- Credentials: Workers have no Vercel OIDC. Every AI Gateway call (mint and text) uses
  `AI_GATEWAY_API_KEY` (a Worker `secret_text`, from the prod item; `provision factory`'s
  `ai-gateway` step makes `<repo>` and `<repo>-dev` keys). Never return it or log it.
- Expiry: tokens can expire about 60 s after minting (prata measured it): acquire the microphone,
  then mint, then connect. A retry mints again.
- Tests: the mint goes through a service with a fake layer; e2e points the Gateway base URL at a
  local stub (bound by the stack for e2e runs only; `cf:deploy` refuses e2e variables) and scripts
  the provider with Playwright's `page.routeWebSocket`; live-provider specs only behind an opt-in
  variable (o-o `VOICE_LIVE_E2E=1`), never in CI.
- The Worker's outbound `fetch` to mint counts toward six connections waiting for headers per
  invocation ([limits](https://developers.cloudflare.com/workers/platform/limits/)): mint once per
  start.

## 3. B: a DO as the WebSocket server

Reference: `$OO/platform/cloudflare/sessions/session-object.ts`,
`$OO/platform/cloudflare/browser/browser-hub.ts`, `$OO/src/app/sessions/services/SessionSocket.ts`.

- The Worker authenticates the upgrade (cookie session, origin check), then forwards it to the
  entity's DO (`idFromName(<entity id>)`); no route reaches the DO directly.
- Hibernation API: `this.ctx.acceptWebSocket(server)`, return `new Response(null, { status: 101,
  webSocket: client })`, handle `webSocketMessage`/`webSocketClose`/`webSocketError`; per-socket
  state in `serializeAttachment` (read back after a wake); the constructor runs again on every wake,
  so keep it cheap; `setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))` for
  app-level keepalives without waking the object. Protocol ping frames get pongs automatically and
  don't wake it; `setTimeout`/`setInterval`, alarms and requests keep it awake
  ([DO WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)).
- Close: reply in `webSocketClose()` unless already closed; `1006` has no frame to acknowledge. On
  compatibility dates ≥ 2026-04-07 the runtime replies to Close frames itself
  ([Workers WebSockets](https://developers.cloudflare.com/workers/runtime-apis/websockets/)).
- Binary frames arrive as `Blob` on compatibility dates ≥ 2026-03-17 (`websocket_standard_binary_type`);
  set `binaryType = 'arraybuffer'` before `accept()` where code expects buffers (same page).
- Received message limit 32 MiB; billing counts incoming messages at 20:1; outgoing messages and
  protocol pings are free (DO limits, DO pricing).
- Protocol versions both ways: a busy object keeps its old code until idle, so a new page meets an
  old object (o-o #322: version bump with fallback, refusal code `4409`, reconnect at the version
  the server names). A reconnect resumes from a durable cursor or revision, never assumes it saw
  everything (o-o `replayed{revision}`).
- Timers per entity are alarms (one per object), not `setTimeout`; re-armed from Postgres by an
  hourly reconcile (o-o ADR 0075).
- e2e: the object learns its database from the caller on every call (o-o ADR 0061 consequences);
  workerd tests prove socket behaviour the unit fakes cannot (`pnpm test:workers`, review category
  `platform-stand-in`).

## 4. D: HTTP streaming

A route returning a `ReadableStream` body (NDJSON) keeps running while the client is connected: no
duration limit for HTTP Workers while connected; CPU limits still apply
([limits](https://developers.cloudflare.com/workers/platform/limits/)). Cancel provider work when
the client disconnects; write what must survive first, stream after. Work after the response:
`ctx.waitUntil`, at most 30 s after the response or disconnect (same page).

## 5. Audio in the Effect UI client

Reference: `$OO/src/app/sessions/voice/`: `services/Microphone.ts` (capture worklet, resampler,
scoped graph), `services/AudioOutput.ts`, `services/SpokenReplies.ts`, `Pcm16Resampler.ts`,
`LiveDictation.ts`.

- Each browser resource is a scoped service (`Effect.acquireRelease`): microphone stream, the
  `AudioContext`, the worklet graph, the socket. Closing the scope stops tracks, disconnects nodes
  and closes the socket; interruption is the End button.
- `AudioContext` at the device rate; resample in code (Safari and Firefox refuse a microphone into a
  context at another rate). Load each worklet module once per context (`audioWorklet.addModule`)
  from a static asset (`public/audio/*.js`, served as-is) or a Blob URL built from source in the
  module (o-o); a worklet runs only while connected towards the destination (a zero-gain node).
- Resume the context inside the user's gesture; handle `visibilitychange`, interruptions and a
  muted track as messages; wake lock while talking.
- Lazy voice code vs the iOS gesture: keep the microphone/`AudioContext` graph in the page's own
  chunk (it must open inside the tap) and start the heavy session chunk's import in parallel from
  the page's lazy loader, not after mount (prata P13 review). Use the monotonic clock
  (`monotonicTimeNanosUnsafe`, not `currentTimeMillis`) for every session timer; close the
  conversation's scope on every exit (`onExit`), bound its RPCs with timeouts, and check the
  signed-in session before every send, including start/recover and the meaning stream.
- Updates reach `update` batched (o-o batches ~32 ms); levels are a Subscription sampling about
  every 100 ms, never one message per audio frame. Audio data never enters the Model.
- A pure, framework-free coordinator (prata's `lib/voice/`) stays as is: wrap it in a client
  service whose ports are the browser implementations, expose its snapshots as a `Stream`, consume
  it in a keyed Subscription. Its tests (scripted frames, fake clock) keep running unchanged.
- Time from `Clock`/`TestClock`; Play tests run the flows over memory services (fake socket, fake
  microphone); DOM/audio behaviour the test hosts cannot run goes to e2e with Chromium's fake media
  (`--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream`).

## 6. Before calling realtime done

- One real conversation on the soak stage from a phone (installed PWA) and a desktop, each model.
- A deploy during a call (soak stage): the client recovers as designed.
- Network loss and recovery, interruption (another app takes audio), screen lock.
- Costs recorded server-side from provider-reported usage, never client numbers.

Traps: a proxy (C) chosen "to be safe" bills every second of every call and drops calls on deploys;
`after()`/`waitUntil` work past 30 s silently dies; a Close frame code like `1008` cannot always be
forwarded unchanged through `close()` (Workers WebSockets page); CSP or the service worker must
never touch the provider socket or `/api/*`.
