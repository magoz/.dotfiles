import { afterEach, expect, test } from "bun:test"
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { WorktreeManager, parseWorktreePorcelain, type ManagerRunner } from "../src/manager"
import { MARKER_FILE, writeMarker } from "../src/marker"

// Herdr-free retirement of `worktree checkout` checkouts: real Git, fake `provision`
// (`db`, `contract`, `retire`). Fixtures default to a provision without `retire` (db releases).
const directories: string[] = []
afterEach(async () => { for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true }) })

const git = async (args: ReadonlyArray<string>) => {
  const child = Bun.spawn(["git", "-c", "user.name=Test", "-c", "user.email=test@local.invalid", "-c", "commit.gpgSign=false", ...args], { stdout: "pipe", stderr: "ignore" })
  return { code: await child.exited, stdout: await new Response(child.stdout).text() }
}

const gitDir = async (checkout: string) => (await git(["-C", checkout, "rev-parse", "--absolute-git-dir"])).stdout.trim()

interface ProvisionState {
  /** `provision contract` lists `retire`. */
  retire: boolean
  /** `provision contract` answers. */
  contract: boolean
  /** What `provision retire` finds labelled `dev.checkout=<target>`; `null`: Docker unavailable. */
  docker: { containers: string[]; volumes: string[] } | null
  /** A `reason` makes `provision retire` fail (exit 2) after removing nothing. */
  failure: string | null
  /** Whether the checkout still existed when `provision retire` ran. */
  ranWithCheckout: boolean[]
}

async function fixture(leaseState: ReadonlyArray<readonly [string, "live" | "missing"]> = [["test", "live"], ["default", "live"]], marked = true, retire = false) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "checkout-manager-"))); directories.push(dir)
  const source = join(dir, "repo"), target = join(dir, "repo-feat-x"), receipts = join(dir, "receipts")
  await mkdir(source)
  await git(["-C", source, "init", "-b", "main"])
  await writeFile(join(source, ".gitignore"), ".env*.local\nnode_modules\n")
  await git(["-C", source, "add", "-A"])
  await git(["-C", source, "commit", "-m", "init"])
  await git(["-C", source, "worktree", "add", "-b", "feat/x", target])
  // What `worktree checkout` writes; `marked = false` is a plain `git worktree add` (Herdr/Pi-like).
  if (marked) writeMarker(await gitDir(target), "feat/x")
  const calls: string[][] = []
  const leases = new Map<string, "live" | "missing">(leaseState)
  // Herdr as the unmarked path sees it; `down` until a test brings it up (the marked path never asks).
  const herdr: HerdrState = { down: true, worktrees: [], workspaces: [], panes: [], agents: [] }
  const provision: ProvisionState = { retire, contract: true, docker: { containers: [], volumes: [] }, failure: null, ranWithCheckout: [] }
  const runner: ManagerRunner = async (provisionOrOther, provisionArgs) => {
    const db = provisionOrOther === "provision" && provisionArgs[0] === "db"
    const command = db ? "provision db" : provisionOrOther
    const args = db ? provisionArgs.slice(1) : provisionArgs
    calls.push([command, ...args])
    if (command === "git") return git(args)
    if (command === "herdr") return answerHerdr(herdr, args)
    if (command === "provision" && args[0] === "contract") return provision.contract
      ? { code: 0, stdout: JSON.stringify({ contractVersion: 1, commands: ["contract", "env", "db", ...(provision.retire ? ["retire"] : [])] }) }
      : { code: 2, stdout: "" }
    if (command === "provision" && args[0] === "retire" && provision.retire) return answerRetire(provision, leases, target, args)
    if (command !== "provision db") return { code: 127, stdout: "" }
    const name = args[args.indexOf("--lease") + 1] ?? ""
    const status = leases.get(name) ?? "none"
    if (args[0] === "list") return { code: 0, stdout: JSON.stringify([...leases.keys()].map((leaseName) => ({ worktree: target, leaseName, branchId: `id-${leaseName}`, connection_url: "https://SECRET.invalid" }))) }
    if (args[0] === "status") return {
      code: status === "live" ? 0 : 1,
      stdout: JSON.stringify({ status, lease: name, worktree: target, ...(status === "none" ? {} : { branch_id: `id-${name}`, releasable: true }) })
    }
    if (args[0] === "release") {
      leases.delete(name)
      return { code: 0, stdout: JSON.stringify({ status: status === "missing" ? "already-gone" : "released", lease: name, branch_id: `id-${name}` }) }
    }
    return { code: 2, stdout: "" }
  }
  const manager = new WorktreeManager(runner, receipts)
  return { dir, source, target, receipts, calls, leases, runner, manager, herdr, provision }
}

/** `provision retire --repo <target> --non-interactive --json`, as provision 0.10.0 answers it. */
const answerRetire = (state: ProvisionState, leases: Map<string, "live" | "missing">, target: string, args: ReadonlyArray<string>) => {
  if (JSON.stringify(args) !== JSON.stringify(["retire", "--repo", target, "--non-interactive", "--json"])) return { code: 1, stdout: "" }
  state.ranWithCheckout.push(existsSync(target))
  const steps = { checkout: target, teardown: { status: "ran", commands: 1 } }
  if (state.failure) return { code: 2, stdout: JSON.stringify({ status: "failed", reason: state.failure, error: "holder at https://SECRET.invalid", ...steps,
    docker: { status: "not-run", containers: [], volumes: [] }, leases: { status: "not-run", released: [] } }) }
  const released = [...leases].map(([lease, status]) => ({ lease, status: status === "missing" ? "already-gone" : "released", branch_name: `agent/${lease}`, branch_id: `id-${lease}` }))
  leases.clear()
  const docker = state.docker
    ? { status: "checked", containers: state.docker.containers.map((name, i) => ({ id: `c${i}`, name })), volumes: state.docker.volumes }
    : { status: "unchecked", reason: "docker not installed at https://SECRET.invalid", containers: [], volumes: [] }
  return { code: 0, stdout: JSON.stringify({ status: "retired", ...steps, docker, leases: { status: "checked", released } }) }
}

interface HerdrState {
  down: boolean
  worktrees: Array<{ path: string; open_workspace_id?: string | null }>
  workspaces: Array<{ workspace_id: string; worktree?: { checkout_path: string } | null }>
  panes: Array<{ pane_id: string; workspace_id: string; cwd?: string | null; foreground_cwd?: string | null }>
  agents: Array<{ pane_id: string; workspace_id: string; agent?: string; agent_status?: string; cwd?: string | null }>
}
const answerHerdr = (state: HerdrState, args: ReadonlyArray<string>) => {
  if (state.down) return { code: 1, stdout: JSON.stringify({ error: { code: "server_not_running" } }) }
  const [noun, verb] = args
  const result = verb !== "list" ? undefined
    : noun === "worktree" ? { type: "worktree_list", worktrees: state.worktrees.map((w) => ({ is_bare: false, is_detached: false, is_linked_worktree: true, is_prunable: false, label: "repo", ...w })) }
    : noun === "workspace" ? { type: "workspace_list", workspaces: state.workspaces.map((w) => ({ agent_status: "unknown", focused: false, label: "repo", number: 1, pane_count: 1, tab_count: 1, active_tab_id: `${w.workspace_id}:t1`, ...w })) }
    : noun === "pane" ? { type: "pane_list", panes: state.panes.map((p) => ({ agent_status: "unknown", focused: false, revision: 0, tab_id: "t", terminal_id: "term", ...p })) }
    : noun === "agent" ? { type: "agent_list", agents: state.agents }
    : undefined
  return result ? { code: 0, stdout: JSON.stringify({ id: `cli:${noun}:list`, result }) } : { code: 2, stdout: "" }
}
/** An unmarked (Herdr/Pi-made) checkout whose workspace is gone; Herdr up, with an idle Pi in the source only. */
async function unmarkedFixture(leaseState?: ReadonlyArray<readonly [string, "live" | "missing"]>, retire = false) {
  const f = await fixture(leaseState, false, retire)
  Object.assign(f.herdr, {
    down: false,
    worktrees: [{ path: f.source, open_workspace_id: "w1" }, { path: f.target, open_workspace_id: null }],
    workspaces: [{ workspace_id: "w1", worktree: { checkout_path: f.source } }],
    panes: [{ pane_id: "w1:p1", workspace_id: "w1", cwd: f.source, foreground_cwd: join(f.source, "sub") }],
    agents: [{ pane_id: "w1:p1", workspace_id: "w1", agent: "pi", agent_status: "idle", cwd: f.source }]
  })
  return f
}
const mutations = (calls: string[][]) => calls.filter((c) => c.includes("release") || c.includes("retire") || c.includes("remove") || (c.includes("branch") && c.includes("-d")))

test("porcelain parser reads branches and flags; rejects malformed output", () => {
  const parsed = parseWorktreePorcelain("worktree /r\0HEAD a\0branch refs/heads/main\0\0worktree /r-x\0HEAD b\0detached\0locked reason\0\0")
  expect(parsed).toEqual([
    { path: "/r", branch: "main", detached: false, bare: false, locked: false, prunable: false },
    { path: "/r-x", branch: null, detached: true, bare: false, locked: true, prunable: false }
  ])
  expect(() => parseWorktreePorcelain("HEAD a\0\0")).toThrow("Invalid authoritative response")
  expect(() => parseWorktreePorcelain("worktree /r\0HEAD a")).toThrow("Invalid authoritative response")
})

test("plan + retire releases leases, removes via git without force, keeps the branch, never calls Herdr", async () => {
  const f = await fixture([["test", "missing"], ["default", "live"]])
  await writeFile(join(f.target, ".env.local"), "IGNORED=1\n") // ignored provisioning files are not dirt
  const plan = await f.manager.planCheckout(f.source, f.target)
  expect(plan.path).toBe(f.target)
  expect(plan.releases).toEqual(["test", "default"])
  expect(plan.cleanup).toBe("db-release")
  const result = await f.manager.retireCheckout(f.source, f.target, f.target, plan.token)
  expect(result).toMatchObject({ status: "retired", path: f.target, cleanup: "db-release", released: ["test", "default"], branch: "kept" })
  expect(result).not.toHaveProperty("docker")
  expect(f.calls.some((c) => c[0] === "provision" && c[1] === "retire")).toBe(false)
  expect(existsSync(f.target)).toBe(false)
  expect((await git(["-C", f.source, "branch", "--list", "feat/x"])).stdout).toContain("feat/x")
  const changes = mutations(f.calls)
  expect(changes.at(-1)).toEqual(["git", "-C", f.source, "worktree", "remove", f.target])
  expect(f.calls.flat()).not.toContain("--force")
  expect(f.calls.some((c) => c[0] === "herdr")).toBe(false)
  const receipt = await readFile(result.receipt, "utf8")
  expect(receipt).toContain('"removed-worktree"'); expect(receipt).toContain('"workspace":null')
  expect(receipt).not.toContain("SECRET")
})

test("checkouts without any lease (no-Vercel repos) retire without releases", async () => {
  const f = await fixture([])
  const plan = await f.manager.planCheckout(f.source, f.target)
  expect(plan.releases).toEqual([])
  await f.manager.retireCheckout(f.source, f.target, f.target, plan.token)
  expect(f.calls.some((c) => c.includes("release"))).toBe(false)
  expect(existsSync(f.target)).toBe(false)
})

test("dirty, primary, current, locked and non-canonical targets are refused before any mutation", async () => {
  const f = await fixture()
  await writeFile(join(f.target, "untracked"), "dirty")
  await expect(f.manager.planCheckout(f.source, f.target)).rejects.toThrow("dirty")
  await rm(join(f.target, "untracked"))
  await expect(f.manager.planCheckout(f.source, f.source)).rejects.toThrow("primary")
  await expect(f.manager.planCheckout(f.target, f.target)).rejects.toThrow("current")
  const alias = join(f.dir, "alias"); await symlink(f.target, alias)
  await expect(f.manager.planCheckout(f.source, alias)).rejects.toThrow("canonical")
  await expect(f.manager.planCheckout(f.source, `${f.target}/`)).rejects.toThrow("canonical")
  await git(["-C", f.source, "worktree", "lock", f.target])
  await expect(f.manager.planCheckout(f.source, f.target)).rejects.toThrow("Not a linked checkout")
  expect(mutations(f.calls)).toHaveLength(0)
})

test("token is required and pins HEAD; a moved checkout is preserved", async () => {
  const f = await fixture()
  await expect(f.manager.retireCheckout(f.source, f.target, f.target, "")).rejects.toThrow("expect-plan")
  const plan = await f.manager.planCheckout(f.source, f.target)
  await expect(f.manager.retireCheckout(f.source, f.target, "yes", plan.token)).rejects.toThrow("confirmation")
  await git(["-C", f.target, "commit", "--allow-empty", "-m", "moved"])
  await expect(f.manager.retireCheckout(f.source, f.target, f.target, plan.token)).rejects.toThrow("identity plan changed")
  expect(mutations(f.calls)).toHaveLength(0)
  expect(existsSync(f.target)).toBe(true)
})

test("a checkout plan token cannot drive the Herdr retirement path", async () => {
  const f = await fixture()
  const plan = await f.manager.planCheckout(f.source, f.target)
  // The Herdr path still requires Herdr inventory (unavailable here) and hashes a
  // different identity domain, so the token is useless there.
  await expect(f.manager.retire(f.source, { path: f.target, workspace: "w" }, f.target, false, undefined, undefined, plan.token)).rejects.toThrow("Command failed")
  expect(f.calls.find((c) => c[0] === "herdr")).toEqual(["herdr", "worktree", "list", "--cwd", f.source])
  expect(mutations(f.calls)).toHaveLength(0)
})

test("--delete-branch uses only safe git branch -d; unmerged branches are retained", async () => {
  const merged = await fixture()
  let plan = await merged.manager.planCheckout(merged.source, merged.target)
  expect((await merged.manager.retireCheckout(merged.source, merged.target, merged.target, plan.token, true)).branch).toBe("deleted")
  const unmerged = await fixture()
  await git(["-C", unmerged.target, "commit", "--allow-empty", "-m", "work"])
  plan = await unmerged.manager.planCheckout(unmerged.source, unmerged.target)
  expect((await unmerged.manager.retireCheckout(unmerged.source, unmerged.target, unmerged.target, plan.token, true)).branch).toContain("retained")
  expect(unmerged.calls.find((c) => c.includes("-d"))).toEqual(["git", "-C", unmerged.source, "branch", "-d", "--", "feat/x"])
  expect(unmerged.calls.flat()).not.toContain("-D")
})

test("git worktree remove failure is recorded and blocks a blind retry", async () => {
  const f = await fixture()
  const plan = await f.manager.planCheckout(f.source, f.target)
  const failing: ManagerRunner = async (command, args, signal) =>
    command === "git" && args.includes("remove") ? { code: 128, stdout: "" } : f.runner(command, args, signal)
  await expect(new WorktreeManager(failing, f.receipts).retireCheckout(f.source, f.target, f.target, plan.token)).rejects.toThrow("Command failed")
  expect(existsSync(f.target)).toBe(true)
  const [name] = await readdir(f.receipts)
  expect(await readFile(join(f.receipts, name ?? ""), "utf8")).toContain('"pending-remove"')
  await expect(f.manager.retireCheckout(f.source, f.target, f.target, (await f.manager.planCheckout(f.source, f.target)).token)).rejects.toThrow("Existing receipt")
})

test("worktree-manage CLI: Herdr-free commands need no HERDR_ENV and refuse Herdr-only options", async () => {
  const f = await fixture([])
  const bin = join(f.dir, "bin"); await mkdir(bin)
  await writeFile(join(bin, "provision"), `#!/bin/sh\n[ "$1" = contract ] && { echo '{"contractVersion":1,"commands":["contract","env","db"]}'; exit 0; }\n[ "$1" = db ] || exit 2\ncase "$2" in list) echo '[]';; status) printf '{"status":"none","lease":"%s","worktree":"%s"}' "$7" "$4"; exit 1;; *) exit 2;; esac\n`)
  await chmod(join(bin, "provision"), 0o755)
  const home = join(f.dir, "home"); await mkdir(home)
  const cli = async (...args: string[]) => {
    const child = Bun.spawn([process.execPath, resolve(import.meta.dir, "../src/manage-main.ts"), ...args], {
      env: { PATH: `${bin}:${process.env.PATH}`, HOME: home }, stdout: "pipe", stderr: "pipe"
    })
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { stdout, stderr, code }
  }
  const refused = await cli("plan-checkout", "--cwd", f.source, "--path", f.target, "--workspace", "w")
  expect(refused.code).toBe(2); expect(refused.stderr).toContain("no --workspace")
  const noToken = await cli("retire-checkout", "--cwd", f.source, "--path", f.target, "--confirm", f.target)
  expect(noToken.code).toBe(2); expect(noToken.stderr).toContain("plan-checkout first")
  const plan = await cli("plan-checkout", "--cwd", f.source, "--path", f.target)
  expect(plan.code).toBe(0)
  const { token } = JSON.parse(plan.stdout)
  const retired = await cli("retire-checkout", "--cwd", f.source, "--path", f.target, "--confirm", f.target, "--expect-plan", token)
  expect(retired.code).toBe(0)
  expect(JSON.parse(retired.stdout)).toMatchObject({ status: "retired", path: f.target, released: [], branch: "kept" })
  expect(existsSync(f.target)).toBe(false)
  expect((await readdir(join(home, ".local", "state", "worktree-manager")))[0]).toContain(".complete.jsonl")
})

test("unmarked worktrees (plain git worktree add, Herdr/Pi) are refused by the marked path before any mutation", async () => {
  const f = await fixture([["default", "live"]], false)
  await expect(f.manager.planCheckout(f.source, f.target)).rejects.toThrow("ownership marker")
  // A marker for another branch, or a malformed one, does not grant ownership either.
  writeMarker(await gitDir(f.target), "feat/other")
  await expect(f.manager.planCheckout(f.source, f.target)).rejects.toThrow("ownership marker")
  await writeFile(join(await gitDir(f.target), MARKER_FILE), "{not json")
  await expect(f.manager.planCheckout(f.source, f.target)).rejects.toThrow("ownership marker")
  expect(mutations(f.calls)).toHaveLength(0)
  expect(existsSync(f.target)).toBe(true)
})

test("a marker removed after planning stops retirement before any release", async () => {
  const f = await fixture()
  const plan = await f.manager.planCheckout(f.source, f.target)
  await rm(join(await gitDir(f.target), MARKER_FILE))
  await expect(f.manager.retireCheckout(f.source, f.target, f.target, plan.token)).rejects.toThrow("ownership marker")
  expect(mutations(f.calls)).toHaveLength(0)
})

test("worktree-manage CLI plan-checkout refuses an unmarked worktree", async () => {
  const f = await fixture([], false)
  const bin = join(f.dir, "bin"); await mkdir(bin)
  await writeFile(join(bin, "provision"), `#!/bin/sh\n[ "$1" = db ] || exit 2\ncase "$2" in list) echo '[]';; *) exit 2;; esac\n`)
  await chmod(join(bin, "provision"), 0o755)
  const child = Bun.spawn([process.execPath, resolve(import.meta.dir, "../src/manage-main.ts"), "plan-checkout", "--cwd", f.source, "--path", f.target], {
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: f.dir }, stdout: "pipe", stderr: "pipe"
  })
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  expect(code).toBe(2)
  expect(stdout).toBe("")
  expect(stderr).toContain("worktree-manage: Not a worktree checkout (no dotfiles-worktree ownership marker)")
})

test("unmarked: plan + retire releases leases, removes via git without force, keeps the branch, asks Herdr read-only", async () => {
  const f = await unmarkedFixture([["test", "missing"], ["default", "live"]])
  await writeFile(join(f.target, ".env.local"), "IGNORED=1\n") // ignored provisioning files are not dirt
  const plan = await f.manager.planUnmarked(f.source, f.target)
  expect(plan).toMatchObject({ path: f.target, releases: ["test", "default"] })
  const result = await f.manager.retireUnmarked(f.source, f.target, f.target, plan.token)
  expect(result).toMatchObject({ status: "retired", path: f.target, released: ["test", "default"], branch: "kept" })
  expect(existsSync(f.target)).toBe(false)
  expect((await git(["-C", f.source, "branch", "--list", "feat/x"])).stdout).toContain("feat/x")
  expect(mutations(f.calls).at(-1)).toEqual(["git", "-C", f.source, "worktree", "remove", f.target])
  expect(f.calls.flat()).not.toContain("--force")
  const herdrCalls = f.calls.filter((c) => c[0] === "herdr")
  expect(herdrCalls.length).toBeGreaterThan(0)
  expect(herdrCalls.every((c) => c[2] === "list")).toBe(true)
  expect(await readFile(result.receipt, "utf8")).toContain('"removed-worktree"')
})

test("unmarked: a Herdr workspace, pane or agent in the checkout refuses before any mutation", async () => {
  const f = await unmarkedFixture()
  const sub = join(f.target, "packages"); await mkdir(sub)
  const cases: ReadonlyArray<readonly [string, (h: HerdrState) => void]> = [
    ["workspace holds", (h) => { h.worktrees[1] = { path: f.target, open_workspace_id: "w2" } }],
    ["workspace holds", (h) => { h.workspaces.push({ workspace_id: "w2", worktree: { checkout_path: f.target } }) }],
    ["pane or agent runs", (h) => { h.panes.push({ pane_id: "w1:p2", workspace_id: "w1", cwd: sub }) }],
    ["pane or agent runs", (h) => { h.panes.push({ pane_id: "w1:p2", workspace_id: "w1", cwd: f.source, foreground_cwd: f.target }) }],
    ["pane or agent runs", (h) => { h.agents.push({ pane_id: "w9:p1", workspace_id: "w9", agent: "opencode", agent_status: "done", cwd: f.target }) }]
  ]
  for (const [reason, change] of cases) {
    const saved = structuredClone({ worktrees: f.herdr.worktrees, workspaces: f.herdr.workspaces, panes: f.herdr.panes, agents: f.herdr.agents })
    change(f.herdr)
    await expect(f.manager.planUnmarked(f.source, f.target)).rejects.toThrow(reason)
    Object.assign(f.herdr, saved)
  }
  // An alias of the checkout is still the checkout.
  const alias = join(f.dir, "alias"); await symlink(f.target, alias)
  f.herdr.panes.push({ pane_id: "w1:p3", workspace_id: "w1", cwd: alias })
  await expect(f.manager.planUnmarked(f.source, f.target)).rejects.toThrow("pane or agent runs")
  expect(mutations(f.calls)).toHaveLength(0)
  expect(existsSync(f.target)).toBe(true)
})

test("unmarked: Herdr down, unknown output or a pane without a directory fails closed", async () => {
  const f = await unmarkedFixture()
  f.herdr.down = true
  await expect(f.manager.planUnmarked(f.source, f.target)).rejects.toThrow("Herdr unavailable")
  f.herdr.down = false
  const unknown: ManagerRunner = async (command, args, signal) =>
    command === "herdr" && args[0] === "pane" ? { code: 0, stdout: JSON.stringify({ result: { type: "tab_list", tabs: [] } }) } : f.runner(command, args, signal)
  await expect(new WorktreeManager(unknown, f.receipts).planUnmarked(f.source, f.target)).rejects.toThrow("Herdr unavailable")
  const missing: ManagerRunner = async (command, args, signal) => command === "herdr" ? { code: 127, stdout: "" } : f.runner(command, args, signal)
  await expect(new WorktreeManager(missing, f.receipts).planUnmarked(f.source, f.target)).rejects.toThrow("Herdr unavailable")
  f.herdr.panes.push({ pane_id: "w1:p2", workspace_id: "w1", cwd: null })
  await expect(f.manager.planUnmarked(f.source, f.target)).rejects.toThrow("reports no directory")
  f.herdr.panes.pop()
  f.herdr.agents.push({ pane_id: "w8:p1", workspace_id: "w8", agent: "pi" })
  await expect(f.manager.planUnmarked(f.source, f.target)).rejects.toThrow("reports no directory")
  expect(mutations(f.calls)).toHaveLength(0)
})

test("unmarked: a pane opening there after the first release stops before the next release and removal", async () => {
  const f = await unmarkedFixture([["test", "live"], ["default", "live"]])
  const plan = await f.manager.planUnmarked(f.source, f.target)
  const opening: ManagerRunner = async (command, args, signal) => {
    const result = await f.runner(command, args, signal)
    if (command === "provision" && args[1] === "release") f.herdr.panes.push({ pane_id: "w1:p9", workspace_id: "w1", cwd: f.target })
    return result
  }
  await expect(new WorktreeManager(opening, f.receipts).retireUnmarked(f.source, f.target, f.target, plan.token)).rejects.toThrow("pane or agent runs")
  expect(mutations(f.calls).filter((c) => c.includes("release"))).toHaveLength(1)
  expect(f.calls.some((c) => c.includes("remove"))).toBe(false)
  expect(existsSync(f.target)).toBe(true)
})

test("unmarked: dirty, primary and current targets are refused; marked checkouts and other tokens are refused", async () => {
  const f = await unmarkedFixture()
  await writeFile(join(f.target, "untracked"), "dirty")
  await expect(f.manager.planUnmarked(f.source, f.target)).rejects.toThrow("dirty")
  await rm(join(f.target, "untracked"))
  await expect(f.manager.planUnmarked(f.source, f.source)).rejects.toThrow("primary")
  await expect(f.manager.planUnmarked(f.target, f.target)).rejects.toThrow("current")
  await expect(f.manager.retireUnmarked(f.source, f.target, f.target, "")).rejects.toThrow("expect-plan")
  const plan = await f.manager.planUnmarked(f.source, f.target)
  await expect(f.manager.retireUnmarked(f.source, f.target, "yes", plan.token)).rejects.toThrow("confirmation")
  // The marked path still refuses it, even with its token.
  await expect(f.manager.retireCheckout(f.source, f.target, f.target, plan.token)).rejects.toThrow("ownership marker")
  // Marked, the unmarked path refuses it; and an unmarked token does not authorize the marked path.
  writeMarker(await gitDir(f.target), "feat/x")
  await expect(f.manager.planUnmarked(f.source, f.target)).rejects.toThrow("without --unmarked")
  await expect(f.manager.retireCheckout(f.source, f.target, f.target, plan.token)).rejects.toThrow("identity plan changed")
  expect(mutations(f.calls)).toHaveLength(0)
  expect(existsSync(f.target)).toBe(true)
})

test("worktree-manage CLI --unmarked plans and retires through a read-only Herdr; refused elsewhere", async () => {
  const f = await fixture([], false)
  const bin = join(f.dir, "bin"); await mkdir(bin)
  await writeFile(join(bin, "provision"), `#!/bin/sh\n[ "$1" = contract ] && { echo '{"contractVersion":1,"commands":["contract","env","db"]}'; exit 0; }\n[ "$1" = db ] || exit 2\ncase "$2" in list) echo '[]';; status) printf '{"status":"none","lease":"%s","worktree":"%s"}' "$7" "$4"; exit 1;; *) exit 2;; esac\n`)
  await writeFile(join(bin, "herdr"), `#!/bin/sh\necho "$*" >> "${join(f.dir, "herdr.log")}"\n[ "$2" = list ] || exit 2\ncase "$1" in worktree) echo '{"result":{"type":"worktree_list","worktrees":[]}}';; workspace) echo '{"result":{"type":"workspace_list","workspaces":[]}}';; pane) echo '{"result":{"type":"pane_list","panes":[]}}';; agent) echo '{"result":{"type":"agent_list","agents":[]}}';; *) exit 2;; esac\n`)
  await chmod(join(bin, "provision"), 0o755); await chmod(join(bin, "herdr"), 0o755)
  const home = join(f.dir, "home"); await mkdir(home)
  const cli = async (...args: string[]) => {
    const child = Bun.spawn([process.execPath, resolve(import.meta.dir, "../src/manage-main.ts"), ...args], {
      env: { PATH: `${bin}:${process.env.PATH}`, HOME: home }, stdout: "pipe", stderr: "pipe"
    })
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { stdout, stderr, code }
  }
  const elsewhere = await cli("list", "--cwd", f.source, "--unmarked")
  expect(elsewhere.code).toBe(2); expect(elsewhere.stderr).toContain("--unmarked applies only")
  const marked = await cli("plan-checkout", "--cwd", f.source, "--path", f.target)
  expect(marked.code).toBe(2); expect(marked.stderr).toContain("--unmarked")
  const plan = await cli("plan-checkout", "--unmarked", "--cwd", f.source, "--path", f.target)
  expect(plan.code).toBe(0)
  const { token, path, releases } = JSON.parse(plan.stdout)
  expect({ path, releases }).toEqual({ path: f.target, releases: [] })
  const retired = await cli("retire-checkout", "--unmarked", "--cwd", f.source, "--path", f.target, "--confirm", f.target, "--expect-plan", token)
  expect(retired.code).toBe(0)
  expect(JSON.parse(retired.stdout)).toMatchObject({ status: "retired", path: f.target, released: [], branch: "kept" })
  expect(existsSync(f.target)).toBe(false)
  expect((await readFile(join(f.dir, "herdr.log"), "utf8")).trim().split("\n").every((line) => line.split(" ")[1] === "list")).toBe(true)
})

const provisionRetireCall = (f: { target: string }) => ["provision", "retire", "--repo", f.target, "--non-interactive", "--json"]

test("provision retire: runs before git worktree remove instead of db release; reports leases and Docker resources", async () => {
  const f = await fixture([["test", "missing"], ["default", "live"]], true, true)
  f.provision.docker = { containers: ["repo-feat-x-pg"], volumes: ["repo-feat-x-pgdata"] }
  const plan = await f.manager.planCheckout(f.source, f.target)
  expect(plan).toMatchObject({ path: f.target, releases: ["test", "default"], cleanup: "provision-retire" })
  const result = await f.manager.retireCheckout(f.source, f.target, f.target, plan.token)
  expect(result).toMatchObject({ status: "retired", path: f.target, cleanup: "provision-retire", released: ["test", "default"],
    docker: { status: "checked", containers: ["repo-feat-x-pg"], volumes: ["repo-feat-x-pgdata"] }, branch: "kept" })
  expect(mutations(f.calls)).toEqual([provisionRetireCall(f), ["git", "-C", f.source, "worktree", "remove", f.target]])
  expect(f.provision.ranWithCheckout).toEqual([true])
  expect(existsSync(f.target)).toBe(false)
  expect(f.calls.some((c) => c[0] === "herdr")).toBe(false)
  const receipt = await readFile(result.receipt, "utf8")
  expect(receipt).toContain('"provision-retired"'); expect(receipt).toContain("container:repo-feat-x-pg"); expect(receipt).toContain("lease:default")
  expect(receipt).not.toContain("SECRET")
})

test("provision retire: Docker unavailable (unchecked) still retires; checkouts without leases still run it", async () => {
  const f = await fixture([], true, true)
  f.provision.docker = null
  const plan = await f.manager.planCheckout(f.source, f.target)
  expect(plan).toMatchObject({ releases: [], cleanup: "provision-retire" })
  const result = await f.manager.retireCheckout(f.source, f.target, f.target, plan.token)
  expect(result).toMatchObject({ cleanup: "provision-retire", released: [], docker: { status: "unchecked", containers: [], volumes: [] } })
  expect(JSON.stringify(result)).not.toContain("SECRET")
  expect(mutations(f.calls)[0]).toEqual(provisionRetireCall(f))
  expect(existsSync(f.target)).toBe(false)
})

test("provision retire: a failure (exit 2) keeps the checkout, reports only its reason, and blocks a blind retry", async () => {
  const f = await fixture([["default", "live"]], true, true)
  f.provision.failure = "locked"
  const plan = await f.manager.planCheckout(f.source, f.target)
  const failure = f.manager.retireCheckout(f.source, f.target, f.target, plan.token)
  await expect(failure).rejects.toThrow("provision retire failed (locked)")
  await expect(failure).rejects.not.toThrow("SECRET")
  expect(existsSync(f.target)).toBe(true)
  expect(f.calls.some((c) => c[0] === "git" && c.includes("remove"))).toBe(false)
  expect(f.calls.some((c) => c[0] === "provision db" && c[1] === "release")).toBe(false)
  const [name] = await readdir(f.receipts)
  const receipt = await readFile(join(f.receipts, name ?? ""), "utf8")
  expect(receipt).toContain('"provision-retire-failed"'); expect(receipt).toContain('"locked"'); expect(receipt).not.toContain("SECRET")
  await expect(f.manager.retireCheckout(f.source, f.target, f.target, plan.token)).rejects.toThrow("Existing receipt")
})

test("provision retire: an exit code that contradicts the result, or unknown output, keeps the checkout", async () => {
  const cases: ReadonlyArray<(stdout: string, code: number | null) => { code: number | null; stdout: string }> = [
    (stdout) => ({ code: 2, stdout }), // "retired" but exit 2
    () => ({ code: 0, stdout: JSON.stringify({ status: "failed", reason: "docker-failed" }) }),
    () => ({ code: 0, stdout: "provision retire: done" }),
    () => ({ code: 1, stdout: "" })
  ]
  for (const answer of cases) {
    const f = await fixture([["default", "live"]], true, true)
    const plan = await f.manager.planCheckout(f.source, f.target)
    const odd: ManagerRunner = async (command, args, signal) => {
      const result = await f.runner(command, args, signal)
      return command === "provision" && args[0] === "retire" ? answer(result.stdout, result.code) : result
    }
    await expect(new WorktreeManager(odd, f.receipts).retireCheckout(f.source, f.target, f.target, plan.token)).rejects.toThrow()
    expect(existsSync(f.target)).toBe(true)
    expect(f.calls.some((c) => c[0] === "git" && c.includes("remove"))).toBe(false)
  }
})

test("provision retire: the plan token pins the cleanup; contract unavailable fails closed", async () => {
  const f = await fixture([["default", "live"]])
  const plan = await f.manager.planCheckout(f.source, f.target)
  expect(plan.cleanup).toBe("db-release")
  f.provision.retire = true // provision upgraded between plan and retire
  await expect(f.manager.retireCheckout(f.source, f.target, f.target, plan.token)).rejects.toThrow("identity plan changed")
  f.provision.contract = false
  await expect(f.manager.planCheckout(f.source, f.target)).rejects.toThrow("Command failed")
  expect(mutations(f.calls)).toHaveLength(0)
  expect(existsSync(f.target)).toBe(true)
})

test("provision retire --unmarked: Herdr read-only checks, then provision retire, then git worktree remove", async () => {
  const f = await unmarkedFixture([["default", "live"]], true)
  const plan = await f.manager.planUnmarked(f.source, f.target)
  expect(plan).toMatchObject({ path: f.target, releases: ["default"], cleanup: "provision-retire" })
  const result = await f.manager.retireUnmarked(f.source, f.target, f.target, plan.token)
  expect(result).toMatchObject({ status: "retired", cleanup: "provision-retire", released: ["default"], docker: { status: "checked" }, branch: "kept" })
  expect(mutations(f.calls)).toEqual([provisionRetireCall(f), ["git", "-C", f.source, "worktree", "remove", f.target]])
  expect(f.calls.filter((c) => c[0] === "herdr").every((c) => c[2] === "list")).toBe(true)
  // A Herdr pane opening there before provision retire stops it.
  const g = await unmarkedFixture([["default", "live"]], true)
  const token = (await g.manager.planUnmarked(g.source, g.target)).token
  g.herdr.panes.push({ pane_id: "w1:p9", workspace_id: "w1", cwd: g.target })
  await expect(g.manager.retireUnmarked(g.source, g.target, g.target, token)).rejects.toThrow("pane or agent runs")
  expect(mutations(g.calls)).toHaveLength(0)
})

test("worktree-manage CLI: retire-checkout through provision retire prints released leases and Docker resources", async () => {
  const f = await fixture([])
  const bin = join(f.dir, "bin"); await mkdir(bin)
  const log = join(f.dir, "provision.log")
  await writeFile(join(bin, "provision"), `#!/bin/sh
echo "$*" >> "${log}"
case "$1" in
  contract) echo '{"contractVersion":1,"commands":["contract","env","db","retire"]}';;
  db) case "$2" in list) echo '[]';; status) printf '{"status":"none","lease":"%s","worktree":"%s"}' "$7" "$4"; exit 1;; *) exit 2;; esac;;
  retire) printf '{"status":"retired","checkout":"%s","teardown":{"status":"none","commands":0},"docker":{"status":"checked","containers":[{"id":"c1","name":"pg-x"}],"volumes":["pg-x-data"]},"leases":{"status":"checked","released":[{"lease":"default","status":"already-gone","branch_name":"agent/x","branch_id":"br-x"}]}}' "$3";;
  *) exit 2;;
esac
`)
  await chmod(join(bin, "provision"), 0o755)
  const home = join(f.dir, "home"); await mkdir(home)
  const cli = async (...args: string[]) => {
    const child = Bun.spawn([process.execPath, resolve(import.meta.dir, "../src/manage-main.ts"), ...args], {
      env: { PATH: `${bin}:${process.env.PATH}`, HOME: home }, stdout: "pipe", stderr: "pipe"
    })
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { stdout, stderr, code }
  }
  const plan = await cli("plan-checkout", "--cwd", f.source, "--path", f.target)
  expect(plan.code).toBe(0)
  const { token, cleanup } = JSON.parse(plan.stdout)
  expect(cleanup).toBe("provision-retire")
  const retired = await cli("retire-checkout", "--cwd", f.source, "--path", f.target, "--confirm", f.target, "--expect-plan", token)
  expect(retired.code).toBe(0)
  expect(JSON.parse(retired.stdout)).toMatchObject({ status: "retired", cleanup: "provision-retire", released: ["default"],
    docker: { status: "checked", containers: ["pg-x"], volumes: ["pg-x-data"] }, branch: "kept" })
  expect(existsSync(f.target)).toBe(false)
  expect(await readFile(log, "utf8")).toContain(`retire --repo ${f.target} --non-interactive --json`)
})
