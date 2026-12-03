import { Schema } from "effect"
import { createHash, randomUUID } from "node:crypto"
import { lstat, mkdir, open, realpath, rename } from "node:fs/promises"
import { homedir } from "node:os"
import { isAbsolute, join, resolve, sep } from "node:path"
import { readMarker } from "./marker"

// Deliberately independent of the Pi-only dashboard inventory. Never inspect env files.
const Text = Schema.String.pipe(Schema.filter((s) => s.length > 0 && s.length < 4096 && !/[\x00-\x1f\x7f]/.test(s) && !s.includes("://")))
const ID = Text.pipe(Schema.filter((s) => /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(s)))
const Path = Text.pipe(Schema.filter(isAbsolute))
const LeaseName = Text.pipe(Schema.filter((s) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(s)))
const Worktrees = Schema.Struct({ result: Schema.Struct({
  type: Schema.Literal("worktree_list"),
  source: Schema.Struct({ repo_root: Path, source_checkout_path: Path }),
  worktrees: Schema.Array(Schema.Struct({
    path: Path, branch: Schema.optional(Schema.NullOr(Text)), is_detached: Schema.Boolean,
    is_linked_worktree: Schema.Boolean, is_prunable: Schema.Boolean,
    open_workspace_id: Schema.optional(Schema.NullOr(ID))
  }))
}) })
const Workspaces = Schema.Struct({ result: Schema.Struct({
  type: Schema.Literal("workspace_list"),
  workspaces: Schema.Array(Schema.Struct({ workspace_id: ID }))
}) })
const Agents = Schema.Struct({ result: Schema.Struct({
  type: Schema.Literal("agent_list"),
  agents: Schema.Array(Schema.Struct({ workspace_id: ID, pane_id: ID,
    agent: Schema.optional(Schema.String), agent_status: Schema.optional(Schema.String),
    launch_pending: Schema.optional(Schema.Boolean)
  }))
}) })
// Herdr read-only shapes for the unmarked (Herdr/Pi-made) checkout path. Locations stay plain
// strings: any shape mismatch fails closed, but an odd path elsewhere must not block every target.
const Location = Schema.optional(Schema.NullOr(Schema.String))
const HerdrWorktrees = Schema.Struct({ result: Schema.Struct({
  type: Schema.Literal("worktree_list"),
  worktrees: Schema.Array(Schema.Struct({ path: Schema.String, open_workspace_id: Schema.optional(Schema.NullOr(Schema.String)) }))
}) })
const HerdrWorkspaces = Schema.Struct({ result: Schema.Struct({
  type: Schema.Literal("workspace_list"),
  workspaces: Schema.Array(Schema.Struct({ workspace_id: Schema.String,
    worktree: Schema.optional(Schema.NullOr(Schema.Struct({ checkout_path: Schema.String }))) }))
}) })
const HerdrPanes = Schema.Struct({ result: Schema.Struct({
  type: Schema.Literal("pane_list"),
  panes: Schema.Array(Schema.Struct({ pane_id: Schema.String, workspace_id: Schema.String, cwd: Location, foreground_cwd: Location }))
}) })
const HerdrAgents = Schema.Struct({ result: Schema.Struct({
  type: Schema.Literal("agent_list"),
  agents: Schema.Array(Schema.Struct({ pane_id: Schema.String, workspace_id: Schema.String, cwd: Location, foreground_cwd: Location }))
}) })
const Leases = Schema.Array(Schema.Struct({ worktree: Path, leaseName: LeaseName, branchId: ID }))
const LeaseStatus = Schema.Struct({ status: Schema.Literal("live", "missing", "none"),
  lease: LeaseName, worktree: Path, branch_id: Schema.optional(ID), releasable: Schema.optional(Schema.Boolean) })
const Released = Schema.Struct({ status: Schema.Literal("released", "already-gone"), lease: LeaseName, branch_id: ID })
const Renewed = Schema.Struct({ status: Schema.Literal("renewed"), lease: LeaseName, expires_at: Text })
const Contract = Schema.Struct({ commands: Schema.Array(Schema.String) })
// `provision retire --json`: only what this caller reports. Free-text fields (`error`, Docker's
// `reason`) are never read, so they can never reach output or receipts.
const RetireReason = Schema.String.pipe(Schema.filter((s) => /^[a-z][a-z-]{0,63}$/.test(s)))
const ProvisionRetire = Schema.Union(
  Schema.Struct({ status: Schema.Literal("retired"), checkout: Path,
    docker: Schema.Struct({ status: Schema.Literal("checked", "unchecked"), containers: Schema.Array(Schema.Struct({ name: Text })), volumes: Schema.Array(Text) }),
    leases: Schema.Struct({ status: Schema.Literal("checked"), released: Schema.Array(Schema.Struct({ lease: LeaseName, status: Schema.Literal("released", "already-gone") })) }) }),
  Schema.Struct({ status: Schema.Literal("failed"), reason: RetireReason })
)

export interface CommandResult { readonly code: number | null; readonly stdout: string }
export type ManagerRunner = (command: string, args: ReadonlyArray<string>, signal?: AbortSignal) => Promise<CommandResult>
export class ManagerError extends Error {}
function refuse(message: string): never { throw new ManagerError(message) }
function decode<A, I>(schema: Schema.Schema<A, I>, output: string): A {
  try { return Schema.decodeUnknownSync(Schema.parseJson(schema))(output) }
  catch { return refuse("Invalid authoritative response; no automatic retry") }
}
async function canonical(path: string): Promise<string> {
  try { return await realpath(path) } catch { return refuse("Checkout identity unavailable") }
}
function unique(values: ReadonlyArray<string>) {
  if (new Set(values).size !== values.length) refuse("Ambiguous authoritative identities")
}
const within = (path: string, parent: string) => path === parent || path.startsWith(parent + sep)

export interface ManagedCheckout {
  readonly path: string
  readonly branch: string | null
  readonly workspace: string | null
  readonly linked: boolean
  readonly current: boolean
  readonly git: "clean" | "dirty" | "unavailable"
  readonly agents: ReadonlyArray<{ readonly kind: "pi" | "opencode" | "unknown"; readonly status: "idle" | "done" | "working" | "blocked" | "unknown" }>
  readonly leases: ReadonlyArray<{ readonly name: string; readonly id: string }>
}
export interface Inventory { readonly source: string; readonly root: string; readonly worktrees: ReadonlyArray<ManagedCheckout> }
export interface Target { readonly path: string; readonly workspace: string }
export interface Plan extends Target { readonly releases: ReadonlyArray<string>; readonly token: string }
/**
 * How a retirement cleans up before the checkout is removed. `provision-retire`: one
 * `provision retire` (the repository's teardown, Docker containers and volumes labelled
 * `dev.checkout=<path>`, every lease), used by the Herdr-free paths when the installed
 * `provision contract` lists `retire`. `db-release`: `provision db release` per lease (the Herdr
 * path, and older provision).
 */
export type Cleanup = "provision-retire" | "db-release"
export interface CheckoutPlan { readonly path: string; readonly releases: ReadonlyArray<string>; readonly cleanup: Cleanup; readonly token: string }
export interface DockerRemoved { readonly status: "checked" | "unchecked"; readonly containers: ReadonlyArray<string>; readonly volumes: ReadonlyArray<string> }
type CleanupReport =
  | { readonly cleanup: "db-release"; readonly released: ReadonlyArray<string> }
  | { readonly cleanup: "provision-retire"; readonly released: ReadonlyArray<string>; readonly docker: DockerRemoved }
/**
 * herdr: a Herdr workspace owns the checkout; agents are checked; Herdr removes it.
 * checkout: Herdr-free (`worktree checkout`); inventory from Git only, no agent
 * checks (the caller guarantees no working sessions); `git worktree remove`.
 * unmarked: a linked checkout without the ownership marker (Herdr/Pi-made, plain
 * `git worktree add`) whose Herdr workspace is gone; as `checkout`, plus Herdr is
 * queried read-only and must prove no workspace, pane or agent still uses it.
 */
type Scope =
  | { readonly kind: "herdr"; readonly target: Target }
  | { readonly kind: "checkout" | "unmarked"; readonly path: string }
const scopePath = (scope: Scope) => scope.kind === "herdr" ? scope.target.path : scope.path

/** Parse `git worktree list --porcelain -z`: NUL-terminated fields, records end with an empty field. */
export function parseWorktreePorcelain(output: string) {
  const records: Array<{ path: string; branch: string | null; detached: boolean; bare: boolean; locked: boolean; prunable: boolean }> = []
  let fields: Array<string> = []
  for (const field of output.split("\0")) {
    if (field !== "") { fields.push(field); continue }
    if (fields.length === 0) continue
    const path = fields[0]?.startsWith("worktree ") ? fields[0].slice("worktree ".length) : refuse("Invalid authoritative response; no automatic retry")
    const branch = fields.find((f) => f.startsWith("branch refs/heads/"))?.slice("branch refs/heads/".length) ?? null
    const flag = (name: string) => fields.some((f) => f === name || f.startsWith(`${name} `))
    records.push({ path, branch, detached: flag("detached"), bare: flag("bare"), locked: flag("locked"), prunable: flag("prunable") })
    fields = []
  }
  if (fields.length > 0) refuse("Invalid authoritative response; no automatic retry")
  return records
}
const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export class WorktreeManager {
  constructor(private readonly run: ManagerRunner,
    private readonly receiptDir = join(homedir(), ".local", "state", "worktree-manager")) {}

  private async command(command: string, args: ReadonlyArray<string>, signal?: AbortSignal, allowedExits: ReadonlyArray<number> = [0]) {
    signal?.throwIfAborted()
    let result: CommandResult
    try { result = await this.run(command, args, signal) }
    catch { return refuse("Command cancelled or unavailable; preserve resources and inspect receipt before retrying") }
    if (result.code === null || !allowedExits.includes(result.code)) refuse("Command failed; preserve resources and inspect receipt before retrying")
    if (result.stdout.length > 1024 * 1024) refuse("Authoritative response exceeded limit")
    return result
  }
  private async json<A, I>(schema: Schema.Schema<A, I>, command: string, args: ReadonlyArray<string>, signal?: AbortSignal) {
    return decode(schema, (await this.command(command, args, signal)).stdout)
  }

  async list(cwd: string, signal?: AbortSignal): Promise<Inventory> {
    const current = await canonical(cwd)
    const wt = await this.json(Worktrees, "herdr", ["worktree", "list", "--cwd", current], signal)
    const ws = await this.json(Workspaces, "herdr", ["workspace", "list"], signal)
    const agents = await this.json(Agents, "herdr", ["agent", "list"], signal)
    const leases = await this.json(Leases, "provision", ["db", "list", "--json"], signal)
    unique(wt.result.worktrees.map((w) => w.path))
    unique(wt.result.worktrees.flatMap((w) => w.open_workspace_id ? [w.open_workspace_id] : []))
    unique(ws.result.workspaces.map((w) => w.workspace_id))
    unique(agents.result.agents.map((a) => a.pane_id))
    unique(leases.map((l) => JSON.stringify([l.worktree, l.leaseName])))
    const source = await canonical(wt.result.source.source_checkout_path)
    const root = await canonical(wt.result.source.repo_root)
    const sourceTop = (await this.command("git", ["-C", current, "rev-parse", "--show-toplevel"], signal)).stdout.trim()
    if (await canonical(sourceTop) !== source) refuse("Herdr source checkout mismatch")
    const worktrees: ManagedCheckout[] = []
    for (const entry of wt.result.worktrees) {
      let git: ManagedCheckout["git"] = "unavailable"
      try {
        if (await canonical(entry.path) === entry.path) {
          const status = await this.command("git", ["-C", entry.path, "status", "--porcelain=v1", "--untracked-files=all"], signal)
          git = status.stdout.length === 0 ? "clean" : "dirty"
        }
      } catch { signal?.throwIfAborted() }
      const workspace = ws.result.workspaces.find((w) => w.workspace_id === entry.open_workspace_id)
      worktrees.push({ path: entry.path, branch: entry.branch ?? null,
        workspace: workspace?.workspace_id ?? null,
        linked: entry.is_linked_worktree && !entry.is_detached && !entry.is_prunable,
        current: within(current, entry.path), git,
        agents: agents.result.agents.filter((a) => a.workspace_id === entry.open_workspace_id).map((a) => ({
          kind: a.agent === "pi" || a.agent === "opencode" ? a.agent : "unknown",
          status: !a.launch_pending && (a.agent_status === "idle" || a.agent_status === "done" || a.agent_status === "working" || a.agent_status === "blocked") ? a.agent_status : "unknown"
        })),
        leases: leases.filter((l) => l.worktree === entry.path).map((l) => ({ name: l.leaseName, id: l.branchId }))
      })
    }
    return { source, root, worktrees }
  }

  /** Herdr-free inventory: Git's worktree list and provision db leases only. No workspaces or agents. */
  private async checkouts(cwd: string, signal?: AbortSignal): Promise<Inventory> {
    const current = await canonical(cwd)
    const listed = parseWorktreePorcelain((await this.command("git", ["-C", current, "worktree", "list", "--porcelain", "-z"], signal)).stdout)
    const leases = await this.json(Leases, "provision", ["db", "list", "--json"], signal)
    unique(leases.map((l) => JSON.stringify([l.worktree, l.leaseName])))
    const primary = listed[0]
    if (!primary || primary.bare) refuse("Primary checkout unavailable")
    const root = await canonical(primary.path)
    const source = await canonical((await this.command("git", ["-C", current, "rev-parse", "--show-toplevel"], signal)).stdout.trim())
    const worktrees: ManagedCheckout[] = []
    for (const [index, entry] of listed.entries()) {
      Schema.decodeUnknownSync(Path)(entry.path)
      let git: ManagedCheckout["git"] = "unavailable"
      let path = entry.path
      try {
        path = await canonical(entry.path)
        const status = await this.command("git", ["-C", path, "status", "--porcelain=v1", "--untracked-files=all"], signal)
        git = status.stdout.length === 0 ? "clean" : "dirty"
      } catch { signal?.throwIfAborted() }
      worktrees.push({ path, branch: entry.branch, workspace: null,
        linked: index > 0 && !entry.detached && !entry.bare && !entry.locked && !entry.prunable,
        current: within(current, path), git, agents: [],
        leases: leases.filter((l) => l.worktree === path).map((l) => ({ name: l.leaseName, id: l.branchId }))
      })
    }
    unique(worktrees.map((w) => w.path))
    return { source, root, worktrees }
  }

  private async target(cwd: string, scope: Scope, signal?: AbortSignal) {
    if (scope.kind === "herdr") Schema.decodeUnknownSync(Schema.Struct({ path: Path, workspace: ID }))(scope.target)
    else Schema.decodeUnknownSync(Path)(scope.path)
    const target = { path: scopePath(scope) }
    if (await canonical(target.path) !== target.path || resolve(target.path) !== target.path) refuse("Use the canonical exact checkout path")
    const inventory = scope.kind === "herdr" ? await this.list(cwd, signal) : await this.checkouts(cwd, signal)
    const selected = inventory.worktrees.find((w) => w.path === target.path)
    if (!selected || (scope.kind === "herdr" && selected.workspace !== scope.target.workspace)) refuse("Exact checkout/workspace identity not found")
    if (!selected.linked || selected.path === inventory.root) refuse("Not a linked checkout; primary/detached/prunable refused")
    // Independently bind Herdr's path to Git's linked checkout and common repository.
    const top = (await this.command("git", ["-C", target.path, "rev-parse", "--show-toplevel"], signal)).stdout.trim()
    const common = (await this.command("git", ["-C", target.path, "rev-parse", "--path-format=absolute", "--git-common-dir"], signal)).stdout.trim()
    const sourceCommon = (await this.command("git", ["-C", inventory.source, "rev-parse", "--path-format=absolute", "--git-common-dir"], signal)).stdout.trim()
    const branch = (await this.command("git", ["-C", target.path, "branch", "--show-current"], signal)).stdout.trim()
    if (!selected.branch || branch !== selected.branch) refuse("Git branch identity mismatch")
    const gitFile = await lstat(join(target.path, ".git"))
    if (await canonical(top) !== target.path || await canonical(common) !== await canonical(sourceCommon) || !gitFile.isFile()) refuse("Git linked checkout identity mismatch")
    const head = (await this.command('git', ['-C', target.path, 'rev-parse', 'HEAD'], signal)).stdout.trim()
    if (!/^[a-f0-9]{40,64}$/.test(head)) refuse('Git head identity unavailable')
    if (scope.kind !== "herdr") {
      // Herdr-free retirement only for checkouts `worktree checkout` created and marked
      // in their private git dir; Herdr/Pi/plain `git worktree add` checkouts need the
      // explicit unmarked scope, which in turn refuses marked ones (one path per owner).
      const gitDir = await canonical((await this.command("git", ["-C", target.path, "rev-parse", "--absolute-git-dir"], signal)).stdout.trim())
      const worktreesDir = join(await canonical(common), "worktrees")
      if (!within(gitDir, worktreesDir) || gitDir === worktreesDir) refuse("Not a linked checkout under the repository's worktrees git dir")
      const marker = readMarker(gitDir)
      const owned = marker !== undefined && marker.branch === selected.branch
      if (scope.kind === "checkout" && !owned) refuse("Not a worktree checkout (no dotfiles-worktree ownership marker); retire Herdr/Pi checkouts with --unmarked")
      if (scope.kind === "unmarked") {
        if (owned) refuse("Checkout has a dotfiles-worktree ownership marker; retire it without --unmarked")
        await this.unusedByHerdr(inventory.source, target.path, signal)
      }
    }
    return { inventory, selected, head }
  }

  /**
   * Unmarked checkouts were usually made by Herdr/Pi: refuse while any Herdr workspace holds
   * the checkout or any pane/agent runs in it or below it (those go through `--workspace`).
   * Read-only list queries; an unreachable server or unknown output fails closed.
   */
  private async unusedByHerdr(source: string, path: string, signal?: AbortSignal) {
    const ask = async <A, I>(schema: Schema.Schema<A, I>, args: ReadonlyArray<string>) => {
      try { return await this.json(schema, "herdr", args, signal) }
      catch { signal?.throwIfAborted(); return refuse("Herdr unavailable or answered unexpectedly; cannot prove no Herdr workspace or agent uses this checkout") }
    }
    const worktrees = await ask(HerdrWorktrees, ["worktree", "list", "--cwd", source])
    const workspaces = await ask(HerdrWorkspaces, ["workspace", "list"])
    const panes = await ask(HerdrPanes, ["pane", "list"])
    const agents = await ask(HerdrAgents, ["agent", "list"])
    // Herdr may report an alias of the checkout: compare both as reported and resolved.
    const inside = async (location: string) => within(location, path) || within(await realpath(location).catch(() => location), path)
    const anyInside = async (locations: ReadonlyArray<string | null | undefined>) => {
      for (const location of locations) if (location && await inside(location)) return true
      return false
    }
    const held = await anyInside([
      ...worktrees.result.worktrees.filter((w) => w.open_workspace_id).map((w) => w.path),
      ...workspaces.result.workspaces.map((w) => w.worktree?.checkout_path)
    ])
    if (held) refuse("A Herdr workspace holds this checkout; retire it with plan/retire --workspace")
    if (panes.result.panes.some((p) => !p.cwd)) refuse("A Herdr pane reports no directory; cannot prove none runs in this checkout")
    const located = new Set(panes.result.panes.map((p) => p.pane_id))
    if (agents.result.agents.some((a) => !a.cwd && !located.has(a.pane_id))) refuse("A Herdr agent reports no directory; cannot prove none runs in this checkout")
    const running = await anyInside([
      ...panes.result.panes.flatMap((p) => [p.cwd, p.foreground_cwd]),
      ...agents.result.agents.flatMap((a) => [a.cwd, a.foreground_cwd])
    ])
    if (running) refuse("A Herdr pane or agent runs in this checkout; close it first")
  }

  private async statuses(selected: ManagedCheckout, signal?: AbortSignal) {
    const names = [...new Set(["test", "default", ...selected.leases.map((l) => l.name)])]
    const statuses: Array<{ name: string; status: "live" | "missing" | "none"; id?: string }> = []
    // Query every lease before ANY release. Missing/none intentionally exit 1.
    for (const name of names) {
      const result = await this.command("provision", ["db", "status", "--worktree", selected.path, "--json", "--lease", name], signal, [0, 1])
      const status = decode(LeaseStatus, result.stdout)
      const recorded = selected.leases.find((l) => l.name === name)
      if (status.lease !== name || status.worktree !== selected.path ||
          (status.status === "none" ? recorded !== undefined : !recorded || status.branch_id !== recorded.id) ||
          (status.status === "live" && result.code !== 0)) refuse("Database lease identity/status mismatch")
      if (status.status !== 'none' && status.releasable !== true) refuse('Database lease is not safely releasable; nothing deleted')
      statuses.push({ name, status: status.status, id: status.branch_id })
    }
    return statuses
  }

  private async retirement(cwd: string, scope: Scope, signal?: AbortSignal) {
    const state = await this.target(cwd, scope, signal)
    const w = state.selected
    if (w.current) refuse("Cannot retire current checkout or its parent")
    if (w.git !== "clean") refuse("Checkout dirty or unavailable")
    if (w.agents.some((a) => a.kind === "unknown" || !["idle", "done"].includes(a.status))) refuse("Agent working, blocked, or unknown; all harnesses must be idle/done")
    return { ...state, statuses: await this.statuses(w, signal) }
  }

  /** The Herdr path always releases leases itself; the Herdr-free paths use `provision retire` when offered. */
  private async cleanup(scope: Scope, signal?: AbortSignal): Promise<Cleanup> {
    if (scope.kind === "herdr") return "db-release"
    const contract = await this.json(Contract, "provision", ["contract"], signal)
    return contract.commands.includes("retire") ? "provision-retire" : "db-release"
  }

  // Distinct token domains: a Herdr plan can never authorize a checkout retirement, or vice versa.
  // Herdr-free tokens also pin the cleanup, so a provision change after planning is refused.
  private token(scope: Scope, state: Awaited<ReturnType<WorktreeManager["retirement"]>>, cleanup: Cleanup) {
    const identity = [state.inventory.root, state.selected.branch, state.head, state.statuses]
    return fingerprint(scope.kind === "herdr" ? [scope.target, ...identity] : [scope.kind, scope.path, cleanup, ...identity])
  }

  async plan(cwd: string, target: Target, signal?: AbortSignal): Promise<Plan> {
    const scope: Scope = { kind: "herdr", target }
    const state = await this.retirement(cwd, scope, signal)
    return { ...target, releases: state.statuses.filter((s) => s.status !== "none").map((s) => s.name), token: this.token(scope, state, "db-release") }
  }

  /** Herdr-free plan for a `worktree checkout` checkout. No agent checks: callers own session safety. */
  async planCheckout(cwd: string, path: string, signal?: AbortSignal): Promise<CheckoutPlan> {
    return this.planPath(cwd, { kind: "checkout", path }, signal)
  }

  /** Plan for an unmarked (Herdr/Pi-made) checkout no Herdr workspace, pane or agent uses. No OpenCode checks. */
  async planUnmarked(cwd: string, path: string, signal?: AbortSignal): Promise<CheckoutPlan> {
    return this.planPath(cwd, { kind: "unmarked", path }, signal)
  }

  private async planPath(cwd: string, scope: Scope & { readonly kind: "checkout" | "unmarked" }, signal?: AbortSignal): Promise<CheckoutPlan> {
    const state = await this.retirement(cwd, scope, signal)
    const cleanup = await this.cleanup(scope, signal)
    // Every recorded lease of the path (provision retire releases all of them). Docker resources
    // and teardown are known only once `provision retire` ran: the retirement reports them.
    return { path: scope.path, releases: state.statuses.filter((s) => s.status !== "none").map((s) => s.name), cleanup, token: this.token(scope, state, cleanup) }
  }

  // Exclusive, append-only, fsync'd journal: a stale/incomplete attempt blocks reuse.
  private async receipt(target: { readonly path: string; readonly workspace: string | null }, operation: string) {
    await mkdir(this.receiptDir, { recursive: true, mode: 0o700 })
    const dir = await lstat(this.receiptDir)
    if (!dir.isDirectory() || dir.isSymbolicLink() || (dir.mode & 0o077) !== 0) refuse("Receipt directory must be private")
    const path = join(this.receiptDir, createHash("sha256").update(target.path).digest("hex") + ".jsonl")
    let file
    try { file = await open(path, "wx", 0o600) } catch { return refuse("Existing receipt: inspect partial completion and archive it manually before another mutation") }
    const append = async (step: string, details: ReadonlyArray<string> = []) => {
      await file.writeFile(JSON.stringify({ operation, path: target.path, workspace: target.workspace, step, details, at: new Date().toISOString() }) + "\n")
      await file.sync()
    }
    try {
      await append("prepared")
      const directory = await open(this.receiptDir, "r")
      try { await directory.sync() } finally { await directory.close() }
    } catch (error) { await file.close(); throw error }
    const complete = async () => {
      await append("complete")
      const archived = path.replace(/\.jsonl$/, `.${randomUUID()}.complete.jsonl`)
      await rename(path, archived)
      const directory = await open(this.receiptDir, "r")
      try { await directory.sync() } finally { await directory.close() }
      return archived
    }
    return { path, append, complete, close: () => file.close() }
  }

  async renew(cwd: string, target: Target, ttl: string, signal?: AbortSignal) {
    if (!/^[1-9][0-9]{0,3}[mhd]$/.test(ttl)) refuse("TTL must be a positive duration such as 7d")
    const { selected } = await this.target(cwd, { kind: "herdr", target }, signal)
    const statuses = await this.statuses(selected, signal)
    if (statuses.some((s) => s.status !== "live")) refuse("All recorded/default/test leases must be live before renewal")
    const receipt = await this.receipt(target, "renew")
    try {
      for (const status of statuses) {
        await receipt.append("pending-renew", [status.name])
        const renewed = await this.json(Renewed, "provision", ["db", "renew", "--worktree", target.path, "--json", "--lease", status.name, "--ttl", ttl], signal)
        if (renewed.lease !== status.name) refuse("Renewal identity mismatch")
        await receipt.append("renewed", [status.name])
      }
      return { status: "renewed", receipt: await receipt.complete() }
    } finally { await receipt.close() }
  }

  async retire(cwd: string, target: Target, confirm: string, deleteBranch = false, signal?: AbortSignal, expectedReleases?: ReadonlyArray<string>, expectedPlan?: string) {
    return this.retireScope(cwd, { kind: "herdr", target }, confirm, deleteBranch, signal, expectedReleases, expectedPlan)
  }

  /**
   * Herdr-free retirement of a `worktree checkout` checkout: same plan token,
   * clean/primary/current refusals, lease releases and receipts as the Herdr
   * path, then `git worktree remove` (never --force). The plan token is required.
   * No agent checks: the caller must not retire a checkout with working sessions.
   */
  async retireCheckout(cwd: string, path: string, confirm: string, expectedPlan: string, deleteBranch = false, signal?: AbortSignal) {
    if (!/^[a-f0-9]{64}$/.test(expectedPlan)) refuse("Run plan first and provide its exact --expect-plan token")
    return this.retireScope(cwd, { kind: "checkout", path }, confirm, deleteBranch, signal, undefined, expectedPlan)
  }

  /**
   * Retirement of an unmarked (Herdr/Pi-made) checkout: everything `retireCheckout` does, the
   * Herdr read-only checks repeated with every re-check. No OpenCode session checks.
   */
  async retireUnmarked(cwd: string, path: string, confirm: string, expectedPlan: string, deleteBranch = false, signal?: AbortSignal) {
    if (!/^[a-f0-9]{64}$/.test(expectedPlan)) refuse("Run plan first and provide its exact --expect-plan token")
    return this.retireScope(cwd, { kind: "unmarked", path }, confirm, deleteBranch, signal, undefined, expectedPlan)
  }

  private async retireScope(cwd: string, scope: Scope, confirm: string, deleteBranch: boolean, signal?: AbortSignal, expectedReleases?: ReadonlyArray<string>, expectedPlan?: string) {
    const target = { path: scopePath(scope), workspace: scope.kind === "herdr" ? scope.target.workspace : null }
    if (confirm !== target.path) refuse("Explicit confirmation must equal the canonical target path")
    const initial = await this.retirement(cwd, scope, signal)
    if (expectedReleases && JSON.stringify([...expectedReleases].sort()) !== JSON.stringify(initial.statuses.filter((s) => s.status !== "none").map((s) => s.name).sort())) refuse("Confirmed release plan changed")
    const cleanup = await this.cleanup(scope, signal)
    if (expectedPlan && expectedPlan !== this.token(scope, initial, cleanup)) refuse('Confirmed identity plan changed')
    const snapshot = (state: typeof initial) => JSON.stringify([state.selected.branch, state.head, state.selected.leases, state.statuses])
    const receipt = await this.receipt(target, "retire")
    try {
      await receipt.append('repository', [initial.inventory.root, initial.selected.branch ?? '', initial.head])
      await receipt.append("release-plan", initial.statuses.filter((s) => s.status !== "none").map((s) => `${s.name}:${s.id}`))
      await receipt.append("cleanup", [cleanup])
      const fresh = await this.retirement(cwd, scope, signal)
      if (snapshot(fresh) !== snapshot(initial)) refuse("Target/leases changed; inspect receipt")
      // Cleanup runs before the checkout is removed: provision retire needs it to exist.
      const report: CleanupReport = cleanup === "provision-retire"
        ? await this.provisionRetire(target.path, receipt, signal)
        : { cleanup, released: await this.releaseLeases(cwd, scope, initial, fresh, receipt, signal) }
      await receipt.append("pending-remove")
      const final = await this.retirement(cwd, scope, signal)
      if (final.head !== initial.head || final.selected.branch !== initial.selected.branch || final.selected.leases.length || final.statuses.some((s) => s.status !== "none")) refuse("Target changed or leases remain; preserve checkout")
      if (scope.kind === "herdr") {
        await this.command("herdr", ["worktree", "remove", "--workspace", scope.target.workspace], signal)
        await receipt.append("removed-worktree-and-workspace")
      } else {
        // Never --force: Git itself refuses modified/untracked or locked checkouts.
        await this.command("git", ["-C", initial.inventory.root, "worktree", "remove", target.path], signal)
        await receipt.append("removed-worktree")
      }
      let branch = "kept"
      if (deleteBranch && initial.selected.branch) {
        await receipt.append("pending-branch-delete", [initial.selected.branch, initial.head])
        try {
          const currentHead = (await this.command('git', ['-C', initial.inventory.source, 'rev-parse', `refs/heads/${initial.selected.branch}`], signal)).stdout.trim()
          if (currentHead !== initial.head) refuse('Branch moved; preserve ref')
          await this.command("git", ["-C", initial.inventory.source, "branch", "-d", "--", initial.selected.branch], signal)
          branch = "deleted"
        } catch { branch = "retained (not safely deletable, including squash merges)" }
        await receipt.append("branch", [branch])
      }
      return { status: "retired", path: target.path, ...report, branch, receipt: await receipt.complete() }
    } finally { await receipt.close() }
  }

  private async releaseLeases(cwd: string, scope: Scope, initial: RetirementState, fresh: RetirementState, receipt: Receipt, signal?: AbortSignal) {
    const released: string[] = []
    for (const lease of fresh.statuses.filter((s) => s.status !== "none")) {
      // Full fresh identity, Git, ALL-agent and remaining-lease checks before each deletion.
      const before = await this.retirement(cwd, scope, signal)
      const expectedRemaining = fresh.selected.leases.filter((l) => !released.includes(l.name))
      if (before.head !== initial.head || before.selected.branch !== initial.selected.branch || JSON.stringify(before.selected.leases) !== JSON.stringify(expectedRemaining)) refuse("Lease/branch identity changed; inspect receipt")
      await receipt.append("pending-release", [lease.name, lease.id ?? 'unknown'])
      const output = await this.json(Released, "provision", ["db", "release", "--worktree", scopePath(scope), "--json", "--lease", lease.name], signal)
      if (output.lease !== lease.name || output.branch_id !== lease.id) refuse("Release identity mismatch; inspect receipt")
      released.push(lease.name)
      await receipt.append("released", [lease.name, lease.id ?? 'unknown'])
    }
    return released
  }

  /**
   * One `provision retire` (teardown, labelled Docker resources, every lease; idempotent, under the
   * checkout lock `provision env` takes). A failed or inconsistent result keeps the checkout and
   * reports only provision's stable `reason`; a rerun of `provision retire` resumes it.
   */
  private async provisionRetire(path: string, receipt: Receipt, signal?: AbortSignal): Promise<CleanupReport> {
    await receipt.append("pending-provision-retire")
    const result = await this.command("provision", ["retire", "--repo", path, "--non-interactive", "--json"], signal, [0, 2])
    const outcome = decode(ProvisionRetire, result.stdout)
    if (outcome.status === "failed" || result.code !== 0) {
      const reason = outcome.status === "failed" ? outcome.reason : "inconsistent-exit"
      await receipt.append("provision-retire-failed", [reason])
      return refuse(`provision retire failed (${reason}); checkout preserved, inspect receipt; rerunning provision retire resumes it`)
    }
    if (outcome.checkout !== path) refuse("provision retire identity mismatch; inspect receipt")
    const released = outcome.leases.released.map((l) => l.lease)
    const docker: DockerRemoved = { status: outcome.docker.status, containers: outcome.docker.containers.map((c) => c.name), volumes: outcome.docker.volumes }
    await receipt.append("provision-retired", [...released.map((l) => `lease:${l}`), `docker:${docker.status}`,
      ...docker.containers.map((c) => `container:${c}`), ...docker.volumes.map((v) => `volume:${v}`)])
    return { cleanup: "provision-retire", released, docker }
  }
}
type RetirementState = Awaited<ReturnType<WorktreeManager["retirement"]>>
type Receipt = Awaited<ReturnType<WorktreeManager["receipt"]>>
