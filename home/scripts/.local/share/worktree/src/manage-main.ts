#!/usr/bin/env bun
import { Effect } from "effect"
import { parseArgs } from "node:util"
import { ManagerError, WorktreeManager, type ManagerRunner } from "./manager"
import { Process, ProcessLive } from "./process"

const lifetime = new AbortController()
const cancel = () => lifetime.abort()
process.once("SIGINT", cancel)
process.once("SIGTERM", cancel)
const runner: ManagerRunner = (command, args, signal) => Effect.runPromise(
  Effect.gen(function* () {
    const service = yield* Process
    return yield* service.capture(command, args).pipe(
      Effect.map((r) => ({ code: 0, stdout: r.stdout })),
      Effect.catchTag("ProcessError", (r) => Effect.succeed({ code: r.exitCode, stdout: r.stdout })),
      // provision retire runs the repository's teardown and removes Docker resources and leases.
      Effect.timeout(command === "provision" && args[0] === "retire" ? "10 minutes" : "60 seconds")
    )
  }).pipe(Effect.provide(ProcessLive)), { signal }
)

try {
  const { values, positionals } = parseArgs({ args: process.argv.slice(2), strict: true, allowPositionals: true,
    options: { cwd: { type: "string" }, path: { type: "string" }, workspace: { type: "string" },
      confirm: { type: "string" }, "expect-plan": { type: "string" }, "expect-releases": { type: "string" }, ttl: { type: "string" }, "delete-branch": { type: "boolean" }, unmarked: { type: "boolean" }, help: { type: "boolean" } }
  })
  const command = positionals[0]
  if (values.help) {
    console.log("worktree-manage list --cwd SOURCE\nworktree-manage plan|renew|retire --cwd SOURCE --path CANONICAL_TARGET --workspace ID\nrenew: --ttl 7d; retire: --confirm CANONICAL_TARGET --expect-plan TOKEN_FROM_PLAN [--delete-branch]\nHerdr-free (worktree checkout): worktree-manage plan-checkout --cwd SOURCE --path CANONICAL_TARGET\n  worktree-manage retire-checkout --cwd SOURCE --path CANONICAL_TARGET --confirm CANONICAL_TARGET --expect-plan TOKEN_FROM_PLAN [--delete-branch]\n  --unmarked: for linked checkouts without the ownership marker (Herdr/Pi-made) whose Herdr workspace is gone;\n  Herdr is queried read-only and must show no workspace, pane or agent there (fails closed).\n  No OpenCode session checks: the caller must not retire a checkout with working sessions.\n  Cleanup before git worktree remove: provision retire (teardown, dev.checkout Docker resources, leases)\n  when provision contract lists retire, else provision db release per lease (plan reports which).\nJSON output only. No automatic retries; inspect ~/.local/state/worktree-manager receipts.")
  } else if (command === "plan-checkout" || command === "retire-checkout") {
    // Herdr-free: never needs HERDR_* identity; only --unmarked asks Herdr, read-only. Explicit source required.
    if (positionals.length !== 1) throw new ManagerError("Expected exactly one command")
    if (values.workspace !== undefined || values.ttl !== undefined || values["expect-releases"] !== undefined) throw new ManagerError("Checkout commands take no --workspace, --ttl or --expect-releases")
    if (!values.cwd || !values.path) throw new ManagerError("Explicit --cwd and exact --path required")
    if (command === "retire-checkout" && !/^[a-f0-9]{64}$/.test(values["expect-plan"] ?? "")) throw new ManagerError("Run plan-checkout first and provide its exact --expect-plan token")
    const manager = new WorktreeManager(runner)
    const unmarked = values.unmarked ?? false
    const retire = [values.cwd, values.path, values.confirm ?? "", values["expect-plan"] ?? "", values["delete-branch"] ?? false, lifetime.signal] as const
    const result = command === "plan-checkout"
      ? await (unmarked ? manager.planUnmarked(values.cwd, values.path, lifetime.signal) : manager.planCheckout(values.cwd, values.path, lifetime.signal))
      : await (unmarked ? manager.retireUnmarked(...retire) : manager.retireCheckout(...retire))
    console.log(JSON.stringify(result))
  } else {
    if (positionals.length !== 1 || !["list", "plan", "renew", "retire"].includes(command ?? "")) throw new ManagerError("Expected list, plan, renew, retire, plan-checkout, or retire-checkout")
    if (values.unmarked !== undefined) throw new ManagerError("--unmarked applies only to plan-checkout and retire-checkout")
    if (process.env.HERDR_ENV !== '1') throw new ManagerError('Run inside the intended Herdr pane')
    if (command === 'retire' && !/^[a-f0-9]{64}$/.test(values['expect-plan'] ?? '')) throw new ManagerError('Run plan first and provide its exact --expect-plan token')
    const manager = new WorktreeManager(runner)
    const cwd = values.cwd ?? process.cwd()
    if (command === "list") console.log(JSON.stringify(await manager.list(cwd, lifetime.signal)))
    else {
      if (!values.path || !values.workspace) throw new ManagerError("Exact --path and --workspace required")
      const target = { path: values.path, workspace: values.workspace }
      const result = command === "plan" ? await manager.plan(cwd, target, lifetime.signal)
        : command === "renew" ? await manager.renew(cwd, target, values.ttl ?? "7d", lifetime.signal)
        : await manager.retire(cwd, target, values.confirm ?? "", values["delete-branch"] ?? false, lifetime.signal,
          values["expect-releases"] === undefined ? undefined : values["expect-releases"] === "" ? [] : values["expect-releases"].split(","), values['expect-plan'])
      console.log(JSON.stringify(result))
    }
  }
} catch (error) {
  // Never serialize command output, parser diagnostics, env values or arbitrary exceptions.
  console.error("worktree-manage: " + (error instanceof ManagerError ? error.message : "Invalid request or operation interrupted; preserve resources and inspect receipts before retrying"))
  process.exitCode = 2
} finally {
  process.removeListener("SIGINT", cancel)
  process.removeListener("SIGTERM", cancel)
}
