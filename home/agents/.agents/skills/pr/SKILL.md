---
name: pr
description: Prepare, create, update, ready, audit, and squash-merge pull requests using the current repository's own policies, tooling, and validation commands. Default runs the full ship (draft → ready → merge → cleanup, stopping at blockers); `draft`, `ready`, `pre-merge`, and `merge` run single stages.
compatibility: Requires git, GitHub CLI authentication, and subagent support.
metadata:
  opencode/slash: 'true'
---

# PR

Manage the current repository's pull request from work in progress through guarded squash merge and
cleanup. This is a parent-session orchestration skill. The parent remains the sole writer and
decision-maker; review children are independent and read-only.

Repository policy comes from the repository, not this skill. Never import another project's stack,
commands, branch conventions, deployment providers, or quality gates.

## Modes

| Invocation                | Behavior                                                                   |
| ------------------------- | -------------------------------------------------------------------------- |
| Load skill `pr`               | Full ship: prepare, create/update, validate, review, mark ready, squash-merge, clean up; stop at the first blocker |
| Load skill `pr` with `draft`         | Prepare, commit, push, and create/update; new PRs start as drafts             |
| Load skill `pr` with `ready`         | Prepare, validate, push, review, and mark the PR ready; never merge          |
| Load skill `pr` with `pre-merge [PR]` | Audit an exact remote PR head; never merge                                   |
| Load skill `pr` with `merge`         | Squash-merge if still open, delete the remote branch, clean up a matching worktree if present |

Natural-language requests that name no stage (for example "create a pr" or "open a pr") mean full
ship. Use a single-stage mode only when the request names it (draft, ready, pre-merge/audit, merge).

A pre-merge PR argument may be a number or URL. With no argument, resolve the PR for the current
branch. In merge and full-ship modes, infer the intended PR and repository from the conversation, supplied PR identity,
branch/remotes, and known checkout paths; the current directory may belong to a different repository.
Infer worktree cleanup separately: remove only a verified matching linked worktree, skip deletion when
none exists, and ask the user when the repository, PR, or cleanup target remains unclear. Never delete
an unrelated worktree or a primary checkout. Only full-ship (default) and `merge` modes merge or clean
up; `draft`, `ready`, and `pre-merge` never do. If the PR is already merged, skip Ready, Pre-merge, and the merge
request, then perform only guarded cleanup. A closed-but-unmerged PR is not eligible for cleanup.

## Authority

Use this precedence when requirements or commands disagree:

1. User instructions and the supplied task/specification
2. Root and applicable nested `AGENTS.md` files or repository-declared equivalents
3. Normative guides explicitly linked by those files
4. Repository-owned manifests, task runners, CI configuration, and required-check settings
5. Clear local precedent in adjacent implementation and tests

Treat inferred precedent as a judgment call, not a documented violation. Missing repository guidance
is a gap to report, not permission to invent policy.

## Interaction model

Invoking a mode authorizes its routine actions. Follow the obvious happy path without asking for
confirmation, narrating every Git step, or treating draft state as a problem.

- Loading skill `pr` (full ship) authorizes everything `draft`, `ready`, and `merge` authorize, run
  in sequence without pausing between stages. Invoking it is the user's explicit authorization to
  mark ready, squash-merge, and perform guarded cleanup once every gate passes. It stops at the first
  real blocker and reports where it stopped; it never weakens a gate to keep going.
- Loading skill `pr` with `draft` authorizes the always-on Conform/Learn/Tidy preparation pass, staging task-owned files,
  committing, pushing, safely updating a rewritten PR branch with an explicit-SHA force lease, and
  creating or updating a PR. A new PR is a draft; an existing draft remains a draft. Do not publish an
  unvalidated new head to a ready PR in this mode; require `ready` or full-ship mode unless the remote
  head is unchanged and only managed metadata is updated.
- Loading skill `pr` with `ready` runs the same preparation pass and additionally authorizes full repository-defined
  validation, independent readiness review, PR body updates, and `gh pr ready` after all gates pass.
- Loading skill `pr` with `pre-merge` authorizes read-only Git/GitHub inspection plus an isolated temporary clone and
  review artifacts outside the repository. All fetch, checkout, installation, and validation work
  occurs in temporary state; the current repository and GitHub state must remain unchanged.
- Loading skill `pr` with `merge` authorizes evidence-aware readiness and pre-merge checks, squash merge, guarded
  source-branch deletion, optional matching linked-worktree removal, and guarded local branch-ref
  deletion. Reuse valid existing evidence; it does not request a fresh full audit. No matching linked worktree is a normal cleanup skip, not a merge blocker. For an already-merged
  PR, it authorizes cleanup only after verifying the merged PR and exact cleanup target. The invocation
  is the user's explicit authorization for those destructive cleanup steps after safety gates pass.

Ask only when work contains genuinely unrelated files, intent or desired branch history remains
ambiguous after inspection, the PR repository or worktree cleanup target is unclear, a closed/merged PR
cannot be handled safely, a destructive or credentialed
validation environment needs attestation, a required check cannot be satisfied, or a product,
architecture, access-control, migration, or scope decision is needed. Routine commit messages, draft
creation, pushes, rebases, history updates, managed-body updates, ready transitions, squash merge, and
verified branch/worktree cleanup do not need a second confirmation in their authorized modes.
Ordinary application sign-in needed only for visual-proof capture is not a request for credential
disclosure or environment attestation; follow the Visual proof authentication policy below.

## Invariants

- Never commit PR work directly to the remote default branch or operate from a detached HEAD,
  ambiguous repository, or unexpected remote. In full-ship, `draft`, or `ready` mode, create a conventional branch
  automatically when intent is clear on the default branch; ask only when its name or scope is
  genuinely ambiguous.
- Protect the default branch. On the current non-default PR branch, rewrite history when needed to
  make the PR reflect intended local work. Capture the previously observed remote head and use
  `--force-with-lease=<ref>:<sha>` with an explicit remote and refspec. Never weaken the lease by
  refreshing its expected SHA and blindly retrying; inspect newly discovered remote-only commits and
  ask before dropping any whose ownership or intent is unclear. Do not merge, close/reopen a PR,
  change its base, or delete a branch unless requested (full-ship and `merge` modes are that request).
  Mark a draft ready only in full-ship, `ready`, or `merge` mode after all gates pass.
- Never run destructive database, production-data, deployment, publish, migration-application,
  infrastructure-apply, or environment-reset commands as ordinary PR preparation. Follow stricter
  repository safety contracts when present.
- Run destructive or credentialed end-to-end checks only when repository guidance identifies the safe
  environment and the operator provides any required attestation. Missing required evidence is `not
run` or `blocked`, never `passed`.
- Infer the exact task-owned path set from the conversation and diff, then stage only those paths.
  Never use broad staging such as `git add -A`, hide unrelated changes, or discard work. Ask only when
  ownership is ambiguous.
- Keep one writer: the parent session. Review subagents never edit.
- Bind every review and validation claim to an unchanged patch digest or commit SHA.
- Preserve draft state in `draft` mode and whenever readiness gates have not passed. Never push an incompletely validated new head to an
  existing ready PR, and always preserve human-authored PR content.
- Stop for unapproved product, architecture, access-control, data, migration, or scope decisions.
- Merge only in `pr`'s full-ship (default) or `merge` mode, only by squash, and only after applicable readiness evidence and
  the final remote-state gate pass. Existing evidence can satisfy these gates under Evidence reuse. Never use administrator bypass, enable auto-merge, enter a merge queue, or fall back to
  merge-commit or rebase strategies.
- Never remove a primary checkout, dirty worktree, mismatched worktree, or branch/ref that moved after
  validation. Cleanup uses exact-path and expected-SHA guards and never uses forced worktree removal.

## Evidence reuse and proportional work

Start every invocation by checking what is already established. A lifecycle transition is not a
reason to repeat work.

- If the relevant code, configuration, dependencies, environment assumptions, and review requirements
  are unchanged, reuse recorded checks, independent reviews, and screenshots. Verify their target
  SHA/digest and current GitHub state; do not rerun them merely because the user now says `ready` or
  `merge`.
- If the head changed, inspect the delta from the last validated/reviewed target. Invalidate only
  evidence affected by that delta. A small, understood change (for example a timeout adjustment with
  a clock-based regression) ordinarily needs focused tests and relevant static checks, not another
  full build, DB reset, browser suite, screenshot capture, temporary clone, or three-axis review.
  Reuse unaffected review evidence and explicitly record what the parent checked in the delta.
- Run new independent review for substantive or risky unreviewed behavior, or when repository policy
  requires it. Review the affected scope/axis; do not automatically re-review the entire PR.
- Missing, failed, stale, or unverifiable required evidence still blocks readiness. Never claim old
  evidence directly tested a newer commit: record its original target and the reason it remains
  applicable, together with delta validation.
- An explicit request for a fresh/full audit runs that audit. Otherwise, `merge` means finish the
  merge and cleanup, not restart Ready and then repeat Ready again in an isolated clone.
- Pending optional deployment checks are not readiness requirements. Wait only for repository-required
  or change-critical checks; disclose optional pending checks without inventing extra gates.
- Keep orchestration proportional: use the existing session evidence and a bounded merge/cleanup
  operation. Do not create bespoke lock daemons, supervisor protocols, or review infrastructure for
  a routine merge. Retain expected-SHA, clean-worktree, identity, and durable-recovery safeguards.

## Two independent review opinions

Whenever a fresh independent review is needed, launch two fresh-context, read-only children in parallel:

| Harness | Primary | Secondary |
| --- | --- | --- |
| OpenCode | `pr-reviewer` (Astra) | `pr-reviewer-opus` (Opus) |
| Pi | `pr-reviewer` (Opus) | `pr-reviewer` with explicit Astra override |

In OpenCode, launch both agents by name with their configured defaults. Omit the model argument
for both, including follow-ups. No reviewer selection or confirmation is needed.
Preflight Astra as `subs-codex/gpt-6.3-astra` and Opus as `subs-claude/claude-opus-5-6`.

The configured review models do not have overlapping provider routes. Never retry the same model
through another provider. Explicit user provider/model selection determines the initial model;
fallback remains automatic unless the user explicitly requires that exact model or forbids fallback.

Both review the **same immutable target, scope, requirements, validation evidence, and assigned axes**.
These are two opinions on the same work, not complementary assignments: never give Standards only to
Opus and Spec only to Astra. A normal full review uses two children total, each covering Standards,
Spec, and Knowledge in separately labeled sections, rather than one child per model per axis. For a
focused follow-up, give both the same affected scope and axes. Do not show either reviewer the other's
findings or inherited implementation rationale before their independent reports are complete.

Before launching, use the harness's model/auth availability check;
a configured model name is not availability proof. If Opus or Astra is
unavailable, automatically fall back to the caller agent's model for the affected slot without waiting
for user confirmation. Resolve the caller's exact provider/model and deduplicate before launching.
Use the matching named reviewer when available. Only Pi needs an explicit override for Astra.
For a different caller model, use an explicit override only when the harness permits it; otherwise
report that fallback blocked.
Preflight the caller model too; if it is unavailable or already failed as unavailable, report that
opinion blocked rather than relaunching it. Report every model fallback with the unavailable model,
reason, and actual model used. A caller-model fallback must be labeled as such.

Deduplicate by underlying model: if the caller matches the other reviewer's model, reuse that opinion
for the same target and axes rather than launching a duplicate. If both preferred models are
unavailable, run only once on the available caller model. Never count two runs of the same model as
two independent opinions. Stricter repository or user requirements for both Opus and Astra still
block readiness when either preferred opinion is missing.

A post-dispatch failure indicating model unavailability (authentication failure, exhausted
quota/credits, rate-limit exhaustion with no retry-after that can make progress, model not found, or
account limit) uses the same automatic order: Opus → available caller model; Astra → available caller
model. Record the exact failure/run identity, signal, and partial evidence, then start the fallback as
a new explicit launch without asking for approval. Do not revisit models already known unavailable in
this invocation. Allow at most one same-model retry for a genuinely transient network blip or timeout,
then follow the fallback order. Other launch, tooling, prompt-runtime, extension, or workflow failures
remain infrastructure blockers: stop, retain the exact failure/run identity and partial evidence, and
follow the harness's recovery guidance before retrying or asking the user. Never switch execution engines
as a fallback.

The default review target is an immutable commit. The parent ensures the current repository worktree
is a clean checkout of the exact head SHA, without discarding or hiding unrelated work. Reviewers read
the changed files from that checkout. Give each child a self-contained task prompt containing, inline:
base SHA, head SHA, the parent-computed digest of `git diff <base>..<head>` for record-keeping,
changed-file inventory, scope/specification, validation results and skips, applicable guidance, and
relevant audit-only axis skill instructions. Fresh children inherit no context. Evidence must be
inline or inside that repository checkout, never an external bundle path. A complete frozen patch
bundle is an alternative only when it fits inline in the task prompt; include the same evidence and
do not silently truncate it.

Neither reviewer may write project files or mutate Git/GitHub state. Keep parent-owned fixes between
review rounds; do not edit or move the checkout while reviewers inspect it. The parent waits for both required results
before editing, verifies and deduplicates findings without dropping their attribution, and dispositions
every finding. A pass from one reviewer never cancels a supported blocker from the other; unresolved
blocker disagreements require clarification, not majority voting.

Record each opinion's exact provider/model, run/output reference, target digest/SHA, axes, verdict, and
parent disposition in review evidence and the managed PR body. Apply Evidence reuse per model and axis:
valid opinions do not need rerunning, but one model's report cannot stand in for the other's. Obtain
only missing or invalidated opinions, recording original targets and delta applicability when reused.
An unavailable-model caller fallback is not a preferred-model opinion; recheck availability when a later invocation needs
that missing opinion. Reusing two valid opinions requires no new launches.

## Review status

Some repositories make the review itself a merge requirement: their base-branch policy requires a
commit status (default context `review`; repository guidance may name another) that the review flow
sets on the exact reviewed commit. Detect it; never assume it.

1. **Detect** read-only against the base repository and branch (the PR's base, also for forks):
   active rulesets via `gh api --paginate repos/<owner>/<repo>/rules/branches/<base>` (a
   `required_status_checks` rule listing the context), and classic protection via
   `gh api repos/<owner>/<repo>/branches/<base>` (`protected`, and
   `protection.required_status_checks.contexts`/`checks`), which needs only read access. A 403
   saying the plan lacks the feature ("Upgrade to GitHub Pro…") means rulesets are absent. Required
   only when either lists the context. Settable only when that entry is unpinned: a non-null ruleset
   `integration_id` or classic `app_id` means another app must report it; record
   `review status: pinned to <app>, not settable` and never post it. When neither lists it, skip
   this section and record `review status: not required by <base> policy`. When detection itself
   fails (other auth errors, network, 5xx), record it and do not set the status; a missing required
   status then blocks the merge visibly instead of being guessed.
2. **Set** it only in Merge, as the last action before the merge call (step 6), and only when all
   hold for the exact current head SHA: the PR is not a draft; both review opinions passed for that
   head (or valid delta reuse) with no open blocker/high and every medium dispositioned; every other
   required context is present with check-run conclusion or status state `success` on that SHA
   (`skipped` and `neutral` count as passing to GitHub but not here: a draft's skipped runs would
   otherwise stand in for real CI). Then:

   ```bash
   gh api --method POST repos/<owner>/<repo>/statuses/<reviewed-head-sha> \
     --raw-field state=success --raw-field context=<context> \
     --raw-field description='<models>: passed'
   ```

   Set only `success`, only that context, only on the reviewed head SHA; never on another PR or
   commit. Re-query the required contexts afterwards; if the POST fails, or the re-query does not
   show every required context (including `<context>`) at `success`, stop without merging. A later
   push leaves the new head without it, which is the point: review the delta first.
3. **Report** in Pre-merge whether the status is required and present. Before Merge it is normally
   absent: when the head meets every Set condition, report `pending: set at merge`, not a blocker;
   otherwise report the unmet condition. The managed PR body records only the requirement
   (`review status: required by <base> policy (set at merge)` or `not required`), never presence,
   so it does not go stale. Pre-merge never sets it.

## Repository discovery

Before choosing commands or gates:

1. Resolve the repository root, remote default branch, current branch, and applicable project guidance.
2. Read root and nearest owner guidance for changed files plus only the normative documents it links.
3. Inspect manifests, lockfiles, task runners, CI workflows, and branch/check configuration needed to
   identify the package manager and required commands.
4. Classify checks as repository-required, behavior-relevant, environment-dependent, or optional.
5. Prefer repository-documented commands. Otherwise infer conservatively from executable configuration;
   do not assume fixed script names or a package manager.
6. Treat deployment-provider checks as ordinary required checks only when the repository or branch
   policy requires them. Do not hardcode a provider.

## Preflight

For every mode, inspect the intended PR's repository, not necessarily the launch directory. In merge
mode, resolve it using the inference rules below before choosing Git/GitHub command targets. Use
explicit repository identities for GitHub calls and explicit verified checkout paths for Git commands;
never apply the launch repository's guidance, branch refs, or worktree list to another repository's PR.
For already-merged remote-only cleanup with no local checkout, skip local Git/runtime preflight checks;
verify GitHub identity and the source push URL directly instead.

1. Confirm repository root, current branch, worktree status, `git` availability, `gh auth status`, and
   the GitHub repository/default branch. Resolve the unambiguous GitHub push remote from the branch
   upstream, configured push remote, remotes, and `gh` repository identity; use `origin` only when it
   is verified as that remote. Verify any repository-declared runtime version.
2. Confirm subagent support and discovery of `pr-reviewer` (also `pr-reviewer-opus` in OpenCode). If missing,
   stop and suggest installing/configuring the dependency; do not silently downgrade independent
   review. Before any fresh review, apply Two independent review opinions to discover/preflight both
   preferred models. Skip this dependency check for verified already-merged cleanup, which runs no review.
3. Detect PR state before any GitHub write. Query open and closed/merged PRs for the head branch. Never
   create a duplicate or reuse a closed/merged PR without asking, except for verified already-merged
   cleanup in `merge` mode. Match repository identity and head SHA, not merely a reused branch name.
4. Resolve the base from an existing PR, otherwise from the remote default branch. Do not silently
   hardcode a different base.
5. Establish intent from the conversation, linked issue, supplied plan/specification, commits, and
   repository guidance. If intent remains ambiguous, ask before reviewing or writing a PR summary.
   Restate a broad instruction ("do everything", "go all in") as an exact scope per repository
   before changing anything; a change a repository's own rules do not justify there (a check its
   findings ledger has no finding for) is proposed, not made.

## Always-on preparation (load skill `pr`: full-ship, `draft`, and `ready` modes)

Run this pass for new or changed work before staging or committing in either mutation mode. Reuse
completed preparation for unchanged content; do not rerun Conform/Learn/Tidy solely for a lifecycle
transition. It keeps every published update aligned with repository policy, but it is not by itself
a merge-readiness claim.

1. Resolve the intended changed paths and perform Repository discovery for their owning areas. Apply
   Migration consolidation to the full PR diff, not just the latest commit or uncommitted changes.
2. Load and follow `conform` in mutation mode for intended implementation, test, and behavior-bearing
   tooling changes. Keep fixes surgical and preserve unrelated work.
   Before building a new check, rule, script or abstraction (even one an issue or plan prescribes),
   search for one the repository or its toolchain already ships, including rules shipped off by
   default; the repository's anti-patterns decide between them.
3. Run the narrowest safe checks needed to catch preparation mistakes, including `git diff --check`
   and applicable changed-file formatting or focused static checks. Broader readiness commands may
   remain `not run` in draft mode but must be reported honestly.
4. Load and follow `learn` to capture only durable knowledge established by the work. It is valid for
   Learn to conclude that nothing should be recorded.
5. Load and follow `tidy` for the affected knowledge and project-instruction scope. Fix stale or
   misplaced guidance exposed by the work without broadening into an unrelated documentation audit.
6. Format approved changed documentation and agent files with repository tooling, validate changed
   links/paths where applicable, and inspect the complete prepared diff for accidental churn.
7. Treat accepted Conform/Learn/Tidy edits as task-owned only when they directly support the current
   work. Ask before including unrelated cleanup, and never stage it silently.

## Migration consolidation

The parent owns consolidation during Always-on preparation; reviewers verify it read-only. This is
about database migration history, not Git commit squashing. Repository migration policy takes precedence.

- Inventory migrations introduced by the full PR relative to its base, grouped by migration stream
  (database/package and runner). Count logical migrations, not companion up/down files or snapshots.
  Skip consolidation when a stream has fewer than two new migrations.
- Default to squashing multiple PR-only, unapplied migrations in the same stream into one coherent
  migration when there is no concrete reason to keep them separate. Routine iterative development is
  not a reason. Inspect contents, dependencies, repository guidance, and application/deployment
  evidence first; being new to the PR does not prove a migration has never been applied.
- Preserve separate migrations when required by repository policy, staged rollout or expand/contract
  boundaries, data-backfill sequencing, transaction constraints, or external dependencies. Never
  combine independent streams or rewrite migrations already in the base or applied to shared/persistent
  environments. Record the concrete reason for keeping multiple migrations.
- If application history, safe equivalence, or the reason for separation is uncertain, ask the user
  before rewriting or accepting the migration layout. Do not silently consolidate or silently waive
  the decision. Disposable local applications require an explicit safe reconciliation plan under
  repository policy; this skill does not authorize database resets or migration application.
- Use repository-supported generation/squash tooling where available and safe. Preserve intended
  schema and data effects, dependency order, and required rollback behavior; update companion files,
  journals, checksums, and snapshots consistently. Do not merely concatenate SQL or discard intermediate
  data transformations. Run relevant safe checks under the existing validation safety rules. Missing
  required migration evidence blocks Ready; never bypass safety restrictions to obtain it.
- Record the affected paths/stream, outcome (`consolidated`, `kept separate` with reason, or `blocked`
  with the question), application-history evidence, and validation in the review context and managed
  PR body when applicable. Supply this policy and disposition to both reviewers for applicable
  Standards/Spec coverage; they report unjustified splits, unsafe rewrites, or evidence gaps, never edit.
- Pre-merge audits this decision against the exact remote patch without changing files. Missing or
  ambiguous evidence blocks readiness until resolved; any needed edits go through preparation and
  invalidate affected validation/review evidence. Merge reuses only a still-applicable disposition.

## Visual proof (visible UI changes)

The PR skill owns the evidence requirement and attachment lifecycle; browser skills own capture. Apply
this step during draft creation/update and Ready, not only when the user explicitly asks for images.
Skip it for changes with no visible UI impact. Pre-merge only audits existing evidence; it never
captures or publishes new assets.

1. Identify the changed UI and the smallest useful set of screenshots. Show the relevant states, such
   as a dialog plus its expanded selector; include responsive or error states when changed. Load and
   follow `agent-browser` for capture. Do not duplicate browser setup instructions here. When the
   change has no visible UI impact, capture nothing and omit the Visual proof section from the PR body
   — no images required.
2. Capture the actual application from the intended checkout or a preview verified to serve that
   revision. Record the source commit SHA or exact uncommitted patch digest, environment, viewport,
   and demonstrated state. Use synthetic data and repository-approved safe environments. Screenshot
   capture does not authorize unsafe database resets, production mutations, deployments, provider
   calls, or authentication bypasses.

   For UI behind login, repository provisioning is the default source of truth and must be exhausted
   before asking the user anything. The agent owns this routine setup:

   1. Read the applicable `AGENTS.md` files and linked environment, sandbox, authentication, seed, and
      testing guides. Inspect repository-owned provision/seed scripts, task-runner commands, test
      helpers, and environment templates for names and workflow—not secret values.
   2. Run the repository-approved provisioning flow for the intended checkout or sandbox. Resolve the
      local URL, synthetic/test identity, seeded account, magic-link helper, and OTP/one-time-code
      retrieval through documented dev tooling, endpoint, or disposable dev-database query.
   3. Use `agent-browser` to authenticate and capture the required states.
      Browser automation may use synthetic, disposable login values obtained through the documented
      provisioning flow, but must not persist or repeat them in the PR body, evidence bundle, commit,
      or final report.

   Do not request an authentication handoff or ask the user to perform the login. Never inspect
   password managers, personal credential stores, shell history, unrelated environment files, or
   production data to discover login material. Never read, print, log, copy, summarize, or return real
   passwords, session tokens, cookies, OTP seeds, recovery codes, or production credentials.

   A login screen, missing pre-existing session, or credentials not being immediately visible is not a
   blocker and is not a reason to ask the user. Diagnose repository provisioning failures using the
   repository's documented recovery path and safe, redacted command evidence. Ask one non-secret
   question only
   after concrete inspection proves that required provisioning guidance is absent or contradictory,
   the approved provisioning command is blocked by a human-owned access or environment decision, and
   no safe repository-owned alternative exists. State the exact failed command or missing decision;
   never ask the user to provide credentials. If safe authentication still cannot be established,
   record visual proof as blocked rather than guessing, bypassing login, editing the DOM, faking state,
   or silently skipping authenticated states.
3. Open and inspect every image before publication: confirm it demonstrates the change, is legible,
   and contains no secrets or private user data. Never substitute mockups, generated images, or
   DOM-edited approximations for actual application evidence. Screenshots prove appearance and the
   captured state, not persistence, provider behavior, or a passing functional test.
4. Upload screenshots only as native GitHub attachments via `gh --attach`; never commit evidence
   images to the PR branch. Save inspected captures to a temporary directory outside the repository
   (for example `/tmp/pr-visual-<branch>/`), never inside the repo checkout. GitHub CLI v2.99.0+
   uploads local images and videos with the repeatable `--attach` flag on `gh pr create/edit/comment`,
   using existing CLI authentication and repository write access. Write the PR body to a file with a
   matching markdown reference per image, using each file's basename so GitHub rewrites it to the
   uploaded asset, then publish body and uploads in one command:

   ```md
   ![Login error state](./login-error.png)
   ```

   ```bash
   gh pr create --draft --body-file /tmp/pr-body.md --attach '/tmp/pr-visual-branch/login-error.png#Login error state'
   gh pr edit <number> --body-file /tmp/pr-body.md --attach '/tmp/pr-visual-branch/login-error.png#Login error state'
   ```

   Repeat `--attach` for each image (up to 50 per command). Alt text after `#` describes the state;
   a reference already in the body keeps the alt text written there. If some attachments upload and
   others fail, the command still updates the PR with the successes but exits non-zero: treat that as
   a partial failure, fix and re-run the missing uploads, never claim complete evidence. Do not
   create public gists or use unrelated image hosts to work around private-repository access. There is
   no commit-based fallback: if native upload is genuinely unavailable (checked via the installed
   command's help), record `blocked` with the reason instead of committing images.
5. Embed the images with short captions in the managed PR body Visual proof section, alongside the
   captured source revision, environment, viewport, and demonstrated state. After every publish or
   body update, verify with `gh pr view <number> --json body -q .body` that each reference was
   rewritten to a `githubusercontent` asset URL and no `./<file>.png` local-path reference remains;
   re-upload anything still local. Local paths are never attachments.
6. On updates, recapture when the relevant UI code, assets, or configuration changes. Reuse existing
   screenshots only when those inputs are unchanged, retaining their original provenance. If safe
   capture or attachment is unavailable, record `blocked` with the reason and missing prerequisite;
   never imply screenshots were attached. A draft may still be created with that disclosure. Missing
   visual evidence blocks Ready when repository-required or change-critical, like other missing checks.

## Full-ship workflow (load skill `pr`, default)

One invocation takes the work from local changes to a merged, cleaned-up PR. Run the existing
workflows in order within the same session, carrying evidence forward instead of repeating it:

1. **Draft:** Draft synchronization. Create or update the PR as a draft.
2. **Ready:** the Ready workflow in full. Run all repository-required validation, independent review
   and review fixes, the documentation pass, and the final gate, then `gh pr ready`.
3. **Merge:** the Merge workflow from step 1, with Evidence reuse satisfying step 2 directly from stage 2.
   Then do the remote-state gate, wait for required remote checks, squash-merge, and guarded cleanup.

Rules:

- Do not stop between stages to report progress or ask for confirmation. The invocation already
  authorizes every stage.
- Wait for repository-required remote checks that are still pending, within a bounded time, before
  the merge request. Arm a background watch rather than sleep-polling. Required checks that fail,
  were never reported, or are still pending at the deadline are blockers.
- A blocker is anything that a single-stage mode would refuse on: a failed or missing required check,
  an unresolved blocker/high finding, an undispositioned medium finding, reviewer disagreement on a
  blocker, base drift or conflicts, required human review or unresolved mandatory threads, a merge
  queue, disallowed squash merge, or any question the Interaction model requires asking. Fix blockers
  the parent can safely resolve within scope (for example lint failures or accepted review findings)
  and continue. Otherwise stop.
- On stopping, leave the PR in the furthest state its evidence supports: a draft if Ready gates did
  not pass, or ready but unmerged if only merge gates failed. Never merge or clean up past a blocker.
  Report the stage reached, the exact blocker, and what to run next (usually plain `pr` again once
  it is resolved; Evidence reuse picks up where this run stopped).
- The final report combines the Ready acceptance report with the Merge workflow report.

## Draft synchronization (load skill `pr` with `draft`; full-ship stage 1)

Draft synchronization publishes work in progress; it does not claim merge readiness. Draft state is
normal and should not produce warnings or extra confirmation prompts. In `draft` mode, if the existing
PR is ready and the operation would change its remote head, stop and require `ready` or full-ship mode
(full ship handles this through the Ready workflow instead of stopping); do not silently retain
ready or auto-merge eligibility for an incompletely validated commit.

1. Complete the Always-on preparation pass, then inspect staged, unstaged, and untracked paths. Infer
   the intended set from the current task and ask only when files are genuinely unrelated or
   ambiguous. For visible UI changes, complete Visual proof capture to the temporary directory
   outside the repository before staging; evidence screenshots are attached via `gh --attach` and
   are never staged or committed. Record blockers when capture is unavailable.
2. Block publication hazards: tracked credentials or environment files, private keys, generated build
   or test artifacts (including evidence screenshots, which are attached via `gh --attach` and never
   committed), unexplained binary/large files, merge
   markers, or unrelated changes. Apply any stricter repository rules.
3. Stage only task-owned paths and run `git diff --cached --check`. A draft may have incomplete tests,
   but its body must report checks honestly.
4. Generate an accurate commit message from the task, repository convention, and diff. Commit when
   needed, then synchronize the current PR branch: use a normal explicit remote/refspec push when it
   fast-forwards. For an intentional rewrite, capture the remote branch SHA before reconciliation and
   push with `--force-with-lease=<full-ref>:<observed-sha> <remote> HEAD:<full-ref>`. On a lease race,
   inspect the new remote history; retry with a new explicit lease only when no unexpected remote-only
   commit would be dropped. Never create another branch merely because the PR branch was rebased.
5. If no open PR exists, create one with `gh pr create --draft`. If a draft exists, update it rather
   than creating another. A ready PR may receive managed-body-only updates when its head is unchanged;
   changing its head requires the Ready workflow.
6. Verify the resulting URL, base, head branch, and remote head SHA.

### Managed PR body

Maintain generated content inside one block:

```md
<!-- pi-pr:start -->

## Summary

<brief change and purpose; smallest useful diagram, tree, pseudocode, or diff sketch when helpful>

## Evidence

- **Before:** <observed behavior, screenshot, or execution result; source revision>
- **After:** <corresponding observed result; source revision and check/capture reference>

## Visual proof

- Capture: source SHA or patch digest, environment, viewport, and demonstrated state
- Captioned image embeds, or `blocked` — reason and missing prerequisite

## Validation

- `command` — passed, failed, or not run (reason)

## Review

...

## Remaining risks

- **Reversibility:** <two-way, one-way, or mixed; rollback path and hard-to-reverse effects>
- **Blast radius:** <affected users, consumers, systems, or data; plausible failure modes>
- <other residual risks or unknowns>
<!-- pi-pr:end -->
```

Replace only this block on later runs. If an existing PR has no block, preserve its body and append
one. If a project-local predecessor left one clearly equivalent managed block, replace that block and
normalize only its boundary markers rather than appending duplicate generated content. Never rewrite
an existing title or text outside the block unless the user explicitly requests it. Record the
reviewed head SHA when readiness evidence exists. Omit the Visual proof section for changes with no
visible UI impact; keep visual evidence separate from functional validation claims.

### PR body communication

Keep prose brief, skip preambles, and use the repository's established domain language. These
presentation guidelines do not replace validation, review evidence, or safety gates.

- **Summary:** explain what changed and why. When it improves understanding, choose the smallest
  useful view: pseudocode for logic, a call tree for execution order, a component tree for UI ownership,
  a shallow file tree for responsibility changes, or Mermaid for interactions. Use a diff sketch when
  the existing shape matters; show the whole small block when most of it is new or omitted context
  would hide ownership or order. Keep only relevant boundaries and place the visual beside the text
  it supports. Plain prose is sufficient for a simple change; do not force a diagram into every PR.
- **Evidence:** prefer a concise before/after comparison of the same behavior or visible state when
  actual comparative evidence exists. Use inspected application screenshots for visual changes and
  exact test names, commands, or focused output for behavior. Label each result with its actual source
  revision or patch digest; distinguish observations from expected behavior. Never fabricate a
  failing-before run, imply an unexecuted check passed, or run unsafe historical code just to complete
  the pair. If before evidence is unavailable, say so and show the verified after result; do not invent
  a new readiness blocker. Omit this section when it adds nothing beyond Validation or Visual proof,
  and reference those sections rather than duplicating logs or image embeds. Existing visual-proof
  requirements and publication safeguards still apply.
- **Remaining risks:** state whether rollback is cheap (**two-way**), hard or irreversible (**one-way**),
  or **mixed**, and explain the practical rollback path and any lasting effects. A Git revert alone
  does not undo data loss, external side effects, or consumer adoption. Describe the plausible blast
  radius, including affected users, consumers, systems, or data and relevant failure modes such as
  mobile layout regressions or API incompatibility. Record uncertainty instead of claiming risk-free
  operation; do not turn this into an exhaustive hypothetical checklist.

## Ready workflow (load skill `pr` with `ready`; full-ship stage 2)

A ready run may create the draft if necessary, but it must not mark the PR ready until all gates pass.

### 1. Establish the review target

- Apply Evidence reuse first; complete only missing or invalidated preparation and checks.
- Resolve the full prepared diff against the current remote base, including confirmed uncommitted
  files when present.
- Refresh Repository discovery for any areas added during preparation.
- Record changed paths and separate implementation/test changes, documentation changes, and
  behavior-bearing tooling/configuration changes.
- Build a validation matrix with each command's source, relevance, safety constraints, and required
  outcome.

### 2. Code loop

1. Treat the Always-on preparation pass as the first Conform iteration. If subsequent edits or review
   fixes change implementation, tests, or behavior-bearing tooling, re-run `conform` surgically before
   freezing the next review target.
2. Format only approved changed files using repository tooling, then run cheap deterministic checks
   such as `git diff --check` followed by the repository-required formatting, type, lint, or static
   checks in increasing cost order.
3. Run focused tests for changed behavior, then the repository's required broader test and build
   commands. When dependency metadata changed, run the repository's lockfile/frozen-install check if
   safe and required. Record environment-dependent skips.
4. Run end-to-end, integration, deployment-preview, migration, or infrastructure validation only when
   relevant and safe under repository policy. Missing evidence for a repository-required or
   change-critical check blocks ready rather than being inferred as success. For visible UI changes,
   complete or refresh Visual proof (captures stay in the temporary directory outside the repository;
   they are attached via `gh --attach`, never committed) and include capture provenance in the inline
   review context before freezing the target.
5. Freeze the complete prepared target before independent review, including documentation from the
   Always-on preparation pass:
   - default to an immutable commit: stage only task-owned prepared paths, run
     `git diff --cached --check`, commit if needed, and ensure the current repository worktree is a
     clean checkout of that head SHA; stop rather than hiding or discarding unrelated work;
   - record base/head SHAs and compute `git diff <base>..<head> | git hash-object --stdin`;
     this digest is record-keeping, not a substitute for the immutable checkout;
   - supply each reviewer the complete inline task context specified in Two independent review opinions;
   - alternatively, use a complete frozen patch bundle only when it fits inline in the task prompt,
     with its exact binary diff and digest plus the same context and evidence;
   - do not edit or move the checkout while reviewers inspect it.
6. When independent review is missing or invalidated, apply Two independent review opinions. For a
   full review, both Opus and Astra cover all three axes against that same immutable target:
   - **Standards**, with the `conform` skill supplied and explicit `--check`/no-edit instructions;
   - **Spec**, with the exact requirements and no inherited implementation rationale, including
     whether an existing tool or rule (built-in, type-aware, or off by default) already does what
     the change builds;
   - **Knowledge**, with `learn` and `tidy` supplied in `--check`/no-edit mode.
     Request a separate verdict for each axis from each reviewer. Reuse unaffected opinions; a focused
     low-risk delta does not automatically require another full review. Do not launch a separate
     Knowledge reviewer when these reports already cover the unchanged documentation.
   - **Formal** (optional, when the `formal-verification` skill is available): in the same round
     and in parallel, launch one fresh `general` subagent (it needs a shell) as a formal reviewer of
     the same target. It loads `formal-verification`, triages whether the diff adds or changes
     concurrent work on shared state (claims, leases, locks, fences, single slots, retries or
     redelivery, outboxes, cleanups racing writers, writes across stores, concurrent handlers) and
     answers "no protocol: skip" when it does not; otherwise it models only what the diff adds or
     changes, time-boxed to 10 minutes, and reports findings as a reviewer does. It writes models
     only to a temporary directory outside the repository and never commits one. Its findings are
     dispositioned like any reviewer's (step 7); it is not one of the two opinions and does not
     count toward the review status. Skip it for a delta that touches no shared state.
     When the repository's model check fails on drift (a committed model's covered file changed),
     the formal reviewer also runs the skill's maintain mode on those models and reports, per
     model, "no effect", the model update the change needs, or a bug; the parent applies the
     update or the repository's re-confirmation (for example a `--sync`) before freezing the next
     target.
7. The parent verifies and dispositions every finding. Blocker/high findings must be fixed; medium
   findings need an explicit fix-or-defer disposition. Ignore unsupported or optional churn.
8. If accepted fixes change implementation, tests, or behavior-bearing tooling, repeat this code loop
   against a new digest. Stop and ask on repeated no-progress findings, reviewer disagreement about a
   blocker, or scope expansion. Do not loop for optional polish.

### 3. Documentation pass

The Always-on preparation pass already runs Learn and Tidy once. After implementation review is stable:

1. Re-run `learn` only when review fixes or later decisions introduced additional durable knowledge.
2. Re-run `tidy` when later changes affected guidance, paths, commands, or project-local agent
   instructions; otherwise retain the already prepared documentation.
3. Format changed documentation/agent files with repository tooling and run the narrowest relevant
   documentation, formatting, stale-reference, and link checks.
4. Confirm the complete target still matches the reviewed implementation, documentation, scope,
   changed paths, and validation evidence. Reuse both Knowledge opinions from the code loop when
   unchanged. If later edits invalidate them, freeze a new complete target and apply Two independent
   review opinions to the affected Knowledge scope with `learn` and `tidy` in `--check`/no-edit mode.
5. When later edits change agent instructions, executable config, or other behavior-bearing tooling
   guidance, include the invalidated Standards and Spec axes in that same review round for both
   models. Tool and capability policy is not documentation-only merely because it is written in
   Markdown. Do not repeat axes already covered by valid opinions on the complete target.
6. Fix blocker/high findings and explicitly disposition medium findings. Re-run only axes invalidated
   by subsequent changes.
7. Return to the code loop only if documentation changed an implementation rule, executable config,
   or exposed a real implementation contradiction.

### 4. Final gate

Before marking ready:

- Recompute implementation and documentation digests and confirm reviewed content did not change.
- Re-run cheap repository-required final checks, including diff and formatting checks where available.
- Confirm every required validation command passed, no blocker/high finding remains, all medium
  findings are dispositioned, and skips/residual risks are explicit.
- Stage only reviewed paths. Ensure no unrelated or unreviewed file enters the commit, then run
  `git diff --cached --check` against the exact index that will be committed.
- Commit if necessary, synchronize the current PR branch with the same explicit remote/refspec normal
  push or explicit-SHA force-lease procedure used above, then verify the remote PR head equals the
  tested commit SHA.
- If no open PR exists, create a draft using Draft synchronization with the already validated commit
  and managed body.
- Update the managed PR body with final evidence, including applicable Visual proof. Verify image
  embeds and uploaded assets after publication; report attachment failures as blocked, not complete.
- Inspect required remote checks, review state, conflicts, and deployment status defined by repository
  or branch policy. Do not substitute remote checks for missing local evidence.
- If all gates pass, run `gh pr ready` without another confirmation; invoking `ready` or full ship
  already granted that authority. If the PR is already ready, update evidence without toggling state.

## Pre-merge workflow (load skill `pr` with `pre-merge [PR]`)

This mode is audit-only and must not edit project files, commits, branches, the current repository's
Git state, or GitHub state.

1. Resolve PR identity and exact remote base/head with read-only Git/GitHub inspection. Apply
   Evidence reuse: use existing valid checks and reviews instead of automatically cloning,
   installing, rerunning suites, or spawning reviewers.
2. Require the current remote base to be an ancestor of the PR head; otherwise report base drift and
   stop rather than rebasing or merging automatically.
3. Inspect draft state, mergeability/conflicts, review decision, required status rollup, unresolved
   review threads, Review status (detect and report only), and repository-required deployment or
   merge-queue state. An absent required check is not a pass (except a Review status reported
   `pending: set at merge`); an optional pending check is not automatically a blocker.
4. Only when required validation is missing/stale, or the user explicitly requests a fresh/full audit,
   create an isolated temporary clone and run the needed checks there. Do not copy this work into a
   second full validation pass. All fetch/install/validation work for this read-only mode stays in
   temporary state, never the current repository; remove the owned temporary clone afterward.
5. Reuse applicable Standards, Spec, and Knowledge opinions per model. Apply Two independent review
   opinions for missing or invalidated coverage; explicit full audits give both models all three axes
   against the same exact base-to-head patch. Use the current repository checkout only when it is
   already clean at the exact head SHA; this mode must not change it to establish a review target.
   Otherwise use the complete inline frozen-patch alternative. Inline evidence from temporary
   validation state; never give reviewers outside-repository paths. If neither review target is
   available, report the missing review as blocked without weakening the audit-only boundary.
6. Report `ready`, `not ready`, or `blocked by missing evidence`, bound to exact base/head SHAs,
   distinguishing reused evidence from newly executed checks. Never merge.

## Merge workflow (load skill `pr` with `merge`; full-ship stage 3)

This mode is intentionally destructive after merge, but it must fail closed before the irreversible
step. Resolve the intended PR and its repository independently of the launch directory. Prefer explicit
PR identity and established task context, then verified branch/remotes and known checkout or workspace
metadata. Inspect the intended repository's `git worktree list --porcelain`, not an unrelated current
repository's list. Do not guess from a directory or branch name alone. If the PR, repository checkout,
or matching worktree remains ambiguous, ask the user before acting.

A primary checkout is sufficient; a removable linked worktree is optional. For an already-merged PR
with no known local checkout, verified GitHub/source-remote identity is sufficient for remote cleanup;
record local cleanup as skipped. Never substitute the launch repository's Git directory. If no matching linked
worktree exists, record worktree deletion as `skipped — no matching linked worktree` and continue with
merge and remote-branch cleanup. Leave unrelated worktrees untouched, including the launch worktree if
it belongs to another repository. Do not create a worktree just to remove it. Run Ready in the verified
PR checkout on the PR branch, not the launch checkout or another branch; if no suitable checkout can
be located for required readiness
work, ask for its location rather than silently skipping gates. A recovery run may start from a
surviving checkout sharing the receipt's validated common Git directory.

Before creating or resuming a receipt, acquire a repository-scoped discovery lock under the intended
repository's common Git directory, or a durable state directory outside all worktrees keyed by immutable
repository identity for remote-only cleanup with no local checkout. Use that same location for the
receipt. Under that lock, resolve the intended PR for a normal run or enumerate receipt filenames
keyed by immutable repository/PR identity for recovery; do not trust receipt contents before locking
the selected key. Acquire one exclusive, process-lifetime per-receipt lock before releasing discovery.
Use OS-released advisory locks or equivalent exclusive primitives with verified stale-owner handling,
and fail closed on live contention. Hold the per-receipt lock through merge and all cleanup so
concurrent invocations cannot duplicate requests or overwrite state. Under that lock, validate receipt
content against GitHub and Git identities. Resume post-merge cleanup when the receipt contains either
authoritative success from this workflow's exact squash request or verified already-merged evidence
collected on this invocation. Already-merged evidence must include GitHub's merged state, merge time,
merge commit, source repository/ref, and PR head SHA recorded at merge matching the cleanup target. Do not infer
the earlier merge method or claim this workflow performed it. A `prepared` receipt with a lost merge
response may use this cleanup-only path on a later explicit invocation after all identity checks pass.
An eligible receipt matching either the exact target worktree, its proven absence, or a recorded
no-worktree skip resumes at the first incomplete milestone without requiring an open PR or attempting
another merge.

1. Establish PR identity and optional cleanup targets before changing anything:
   - resolve one unambiguous open or merged PR and its source repository, non-default head branch,
     and head SHA (recorded at merge if already merged); stop for a closed-but-unmerged PR;
   - when a local checkout is known, enumerate the intended repository's registered worktrees,
     including checkouts created with
     `--ignore-other-worktrees`. Infer a linked target from repository identity, branch, head SHA,
     and task context. If none matches, record a skip; if multiple candidates or conflicting evidence
     remain, ask. A dirty or moved candidate is unsafe, not evidence that no worktree exists;
   - for a selected linked target, require clean status, local `HEAD` and branch ref matching the PR
     head, and no other worktree with a symbolic `HEAD` for that branch. Never remove a primary
     checkout, unrelated worktree, reused branch, or additional local commits;
   - record the intended repository's absolute common Git directory, primary checkout, GitHub source
     repository identity, pinned source push URL, full source ref, and expected head SHA. Record the
     linked target's administrative ID, canonical path, and bidirectional `.git`/`gitdir` mapping
     when present; otherwise record a null worktree target and explicit skip reason. Record any local
     branch cleanup candidate separately; it need not exist or be checked out for cleanup-only runs.
     For remote-only cleanup, record null local repository/worktree/ref targets and the state directory;
   - reject symlink/path identity ambiguity, verify the source ref at the pinned URL, and verify the
     source branch is not default/protected. An absent remote ref is acceptable only for an already
     merged PR; a present ref must still match its recorded head SHA. Unsafe candidates require a
     question or a reported blocker, never forced cleanup; a verified no-worktree skip does not block.

   If GitHub confirms the PR is already merged, record the verified already-merged evidence and cleanup
   identities in a durable `merged` receipt using step 5's persistence rules, with merge provenance
   `observed-existing` rather than `performed-squash`. Skip steps 2–7 and continue at step 8. Do not
   commit, push, mark ready, rerun reviews, or request another merge on this path. If identity or merged
   evidence cannot be verified, stop without deleting anything.

2. Apply Evidence reuse to Ready. If preparation, checks, and reviews are already sufficient, do not
   run them again. For a changed head, inspect and validate only the affected delta, escalating to
   broader checks/review when warranted. Update managed evidence only as needed; verify clean state
   and exact local/remote head. Mark a draft ready only once applicable gates are satisfied.
3. Run the lightweight Pre-merge remote-state gate against that head, reusing the readiness evidence
   from step 2. Do not automatically create an isolated clone or run another test/review cycle.
   Missing required evidence blocks merge (a Review status `pending: set at merge` is not missing);
   request a fresh/full audit only when actually needed.
4. Immediately before merging, re-query base/head SHAs, draft state, mergeability, required checks,
   reviews, unresolved threads, and repository-required deployment or queue state. If the base or head
   changed, the evidence is stale: rerun the affected Ready/Pre-merge gates. A required Review
   status that is still absent is expected here; it is set in step 6. Detect merge-queue
   requirements before the merge call and stop if a queue applies; this mode supports only an
   immediate squash merge and never enables auto-merge or enqueues a PR.
5. Record a durable cleanup receipt in the locked location established above, outside any removable
   worktree (the intended repository's common Git directory, or remote-only durable state directory).
   Include repository/PR identity, reviewed base/head, source repository and pinned URL, remote/local
   full refs, optional worktree administrative ID and path mappings, common Git directory, and lifecycle
   state. Record worktree and local-ref skips with reasons, never as successful deletions.
   Persist milestones crash-durably: write and sync a temporary file, atomically replace the receipt,
   then sync its parent directory before the next destructive step. Use `prepared`, `merged`,
   `remote-deleted`, `leases-released` (or `leases-skipped`), `worktree-removed` (or
   `worktree-skipped`), and `local-ref-deleted` (or
   `local-ref-skipped`, including an already-absent ref). Only a receipt containing the
   verified `merged` milestone, with either `performed-squash` direct-response evidence or
   `observed-existing` GitHub evidence, may resume automatic cleanup or bypass the open-PR requirement.
   A `prepared` receipt alone never authorizes cleanup; a later explicit invocation must first verify
   and persist already-merged evidence as described above.
   **Box's `merge-queue`.** Before the merge call, run `merge-queue queue <owner>/<repo>`. If it
   lists the repository (o-o today), that repository merges only through it: never call GitHub's
   merge API, never `gh pr merge`, never set `review` yourself (merge-queue sets it on the exact
   head it tested). Instead, once every Ready/Pre-merge gate and the review passed, run
   `merge-queue merge <owner>/<repo> <number> --head <head-sha> --review '<≤140 chars: reviewers and
   verdict>' --watch-deploy` (add `--ci-changes-reviewed` when the review covered CI files) and follow
   it to its exit code: 0 merged (and deployed), 1 not merged (its last line says why and what to do),
   2 refused or service unreachable, 3 merged but not what was tested (stop, report at once), 4 merged
   but the deploy failed or is unconfirmed (report; never re-queue a merged PR). It squash-merges with
   the PR title, so cleanup (steps 7–8) follows only after exit 0 or 4. `merge-queue --help` explains
   it; it is not GitHub's merge queue and runs no tests itself. A repository it doesn't list merges as
   below.

6. Confirm the repository permits squash merging. Use GitHub's immediate merge API rather than
   `gh pr merge`, because the latter may implicitly enqueue or enable auto-merge on queue-protected
   branches. When the base policy requires a Review status, set it first under that section's
   conditions and re-query. Supply `merge_method=squash` and the reviewed head SHA as the
   server-side head precondition. Do not use administrator bypass or another merge method:

   ```bash
   gh api --method PUT repos/<owner>/<repo>/pulls/<number>/merge \
     --raw-field merge_method=squash \
     --raw-field sha=<head-sha>
   ```

   GitHub does not offer an atomic expected-base precondition for this API. Re-query the base
   immediately before the call and require repository merge policy/checks to govern any server-side
   base movement during the request. Do not claim atomic exact-base binding. If the repository or user
   requires the merge to be locked to the audited base SHA, stop because this mode cannot guarantee
   that constraint through GitHub's API.

7. Treat only the direct response to this workflow's exact API request with `merged: true` as
   authoritative proof of the requested squash merge. Atomically persist that response, `mergedAt`,
   merge commit, and `performed-squash` provenance before advancing the receipt. After an ambiguous or
   lost response, query the PR only to report current state; a later merged state does not prove this
   squash request won over a concurrent merge. Do not advance cleanup automatically in that run—retain
   the branch/worktree and `prepared` receipt. A later explicit `pr` invocation with `merge` may verify an
   already-merged PR and perform cleanup without claiming the earlier merge method. If GitHub confirms
   the PR remains open and the request definitely failed, a later invocation may rerun readiness/audit
   before another merge attempt.

   Before implementing steps 8–10, define phase-specific predicates. Never reuse one validator whose
   remote-ref assumptions span multiple receipt milestones:

   | Receipt phase | Required remote-ref state | Local validation |
   | --- | --- | --- |
   | `merged`, before remote cleanup | absent, or exactly the receipt head SHA | worktree/ref identity may be checked |
   | `remote-deleted` | absent | validate worktree/ref only; remote presence must not be required |
   | `worktree-removed` / `worktree-skipped` | absent | validate only remaining local-ref cleanup |

   If helper code is needed, separate `validate_remote_before_deletion`,
   `validate_remote_after_deletion`, and `validate_worktree_and_local_ref`, or require an explicit
   expected-remote-state argument with no default. The local validator must perform no remote-ref
   existence check. Do not copy or adapt a temporary merge script from another PR; construct this
   invocation from the locked receipt and these phase predicates. An absent ref is expected success
   after `remote-deleted`, never evidence that the source ref changed.
8. After confirmed merge, atomically delete the remote source branch only when it still points to the
   receipt's expected head SHA (reviewed head, or verified head recorded at merge for cleanup-only).
   Revalidate that the pinned push URL still identifies the recorded source
   repository; re-query the source repository's current default branch, protection, and applicable
   rulesets; and refuse deletion if the source branch is now default or protected. Query the exact full
   ref there, then push the deletion to that URL with mandatory
   `--force-with-lease=<full-ref>:<head-sha>`. Treat an already absent live ref as success. A "moved"
   ref means the live lookup returned a nonempty SHA different from the receipt head; absence is not
   movement. Never use an unguarded deletion or retry against a moved ref. After deletion, verify the
   ref is absent and durably persist `remote-deleted` before any local cleanup. From that milestone
   onward, no worktree or local-ref predicate may require the remote ref to exist. If deletion fails,
   retain local recovery state and report that merge succeeded but cleanup is incomplete.
9. Dispatch local cleanup from the receipt's recorded worktree target; do not infer or select a new
   target after remote deletion.

   - **No linked target:** persist `worktree-skipped` with its recorded reason and do not invoke
     worktree removal. For remote-only cleanup with no local checkout, also persist
     `local-ref-skipped — no local checkout` and proceed to step 11. Otherwise re-enumerate the
     intended repository's worktrees. If the branch is checked out anywhere, including the primary
     checkout, retain it and persist `local-ref-skipped — checked out`; do not switch or detach a
     checkout just to delete the ref. If the local ref is absent, record that outcome. If it is present
     at the receipt SHA and not checked out, delete it using step 10's expected-old-SHA guard. If it
     moved, retain it and report the conflict. Then proceed to step 11.

   - **Worktree processes (recorded linked target only):** before releasing leases or removing the
     worktree, stop every process still running from it: dev servers, their `portless run` wrappers
     (whose exit drops the route), watchers and test runners. Enumerate processes owned by the
     current user whose working directory is the exact canonical target path or inside it (on Linux
     `readlink /proc/<pid>/cwd`; elsewhere an equivalent such as `lsof -a -d cwd`), excluding this
     session's own process tree. Send SIGTERM to each process group, wait a bounded time, and verify
     every process exited; never SIGKILL silently. Never stop shared services that merely serve the
     worktree, such as the Portless proxy, system services, databases, or another worktree's
     processes, and never edit Portless state files: Portless prunes the routes of stopped processes
     itself. Persist `processes-stopped` with the stopped commands and PIDs, or `processes-skipped`
     with the reason (none found, or enumeration unsupported on this host). If any process survives
     or cannot be verified, persist the partial outcome, do not remove the worktree, and report
     cleanup as incomplete. Recovery from `processes-stopped` re-enumerates before continuing.

   - **Sandbox database leases (recorded linked target only):** before removing the worktree,
     release every sandbox database lease recorded for that exact canonical checkout path, while its
     ignored environment files still hold the credentials the release needs. After the worktree is
     gone, the lease tool cannot authenticate and the databases wait for their expiry instead. When
     the repository or host provides a lease tool (for example `provision db`), enumerate leases from
     its own records (`provision db list --json`), match on the exact recorded canonical path, and
     release each one with `provision db release --worktree <path> --lease <name>`, covering `default`, `test`,
     and any extra named leases. Never read, print, or copy environment values. Release only leases
     whose recorded path equals the target; never release by label or name pattern alone. Persist
     `leases-released` with the released lease names before worktree removal, or `leases-skipped`
     with the reason when no lease tool or no recorded lease exists. If any release fails or cannot
     be verified, persist the partial outcome, do not remove the worktree, and report cleanup as
     incomplete so it can be retired manually; never force a release. Recovery from
     `leases-released` proceeds to worktree removal without releasing again.

   - **Recorded linked target:** re-enumerate every registered worktree and require that only the
     recorded target has a symbolic `HEAD` for the local branch. Revalidate its administrative ID,
     exact registered/canonical path, bidirectional path mapping, clean status, checked-out head, and
     local branch ref. These are local predicates only: do not require or query a present remote source
     ref. Git provides no atomic identity lock spanning worktree verification and removal, so require
     exclusive local ownership of all worktree mutations under the common Git directory. The parent
     must be the sole writer, with no active child or other Git/worktree mutator; if that
     exclusion cannot be established, stop and retain the receipt for manual cleanup rather than
     claiming concurrency safety.

     Run the guarded cleanup in one final shell operation from a stable directory outside the target,
     without launching other work. Open a `git update-ref --stdin` transaction that queues deletion of
     the full local branch ref at the expected SHA, then `prepare` it so Git holds and verifies the ref
     lock. While that transaction remains prepared:
     - re-check local worktree identity and cleanliness without a remote-presence predicate;
     - remove the exact linked worktree without `--force` through the recorded common Git directory;
     - commit the prepared ref deletion only after removal succeeds, or abort it if removal fails.

     After worktree removal, atomically persist the `worktree-removed` milestone before committing the
     ref transaction, then persist `local-ref-deleted`. Do not run broad `git worktree prune`; remove
     only the recorded worktree and its own administrative entry. If the transaction or removal fails,
     never retry with force.

10. Remote-only recovery revalidates GitHub/source-remote identity against its durable receipt and
    retains the local cleanup skips. Other recovery from `remote-deleted`, `worktree-removed`, or
    `worktree-skipped` must use a surviving checkout with the same validated common Git directory.
    Recovery must dispatch from the persisted milestone, not rerun a pre-deletion validator:
    `remote-deleted` requires the remote ref to remain absent and starts with worktree/local cleanup;
    `worktree-removed` or `worktree-skipped` starts with local-ref cleanup. Never require the remote ref
    to equal the receipt SHA after any of these milestones. For a null worktree target, retain the skip
    and follow step 9's no-worktree path; do not infer a new deletion target during recovery.
    For a recorded linked target, when both the recorded target path and administrative
    entry are absent, treat removal as proven even if a crash prevented its milestone write and
    durably advance to `worktree-removed`. Immediately before local ref deletion, re-enumerate every
    registered worktree and refuse deletion if any has a symbolic `HEAD` for that branch. If none does
    and the local ref still equals the receipt SHA, delete it with an expected-old-SHA transaction; if
    already absent, mark it complete; if moved, retain it and report the conflict. This recovery path
    never recreates or removes another worktree.
11. The final cleanup operation removes the durable receipt, syncs the receipt directory, and releases
    its lock only after every applicable guarded milestone succeeds or an explicitly allowed skip is
    recorded. A no-worktree skip or retained checked-out local branch is not incomplete cleanup; unsafe
    or ambiguous targets and failed deletions remain incomplete. After its tool call, make no further
    filesystem, Git, GitHub,
    validation, or subagent calls. Return the prepared final response directly so the session does not
    depend on a deleted working directory.

Report **squash-merged** only with the direct successful squash response; otherwise report **already
merged** when GitHub confirms an existing merge, without asserting its method. Report the PR URL,
reviewed base/head (or recorded head and merge evidence for cleanup-only runs), merge commit, remote
branch deletion, local branch deletion, stopped worktree processes, and worktree removal (or explicit
skip reasons). Derive each
reported cleanup outcome from the last durable receipt milestone plus live verification, not from the
latest exception text. A later worktree/local-ref failure cannot downgrade a persisted
`remote-deleted` milestone to "remote deletion not performed." Use "source ref changed" only when a
live nonempty source ref points to a different SHA; report an absent ref as deleted/already absent.
Distinguish a successful merge with incomplete cleanup from fully completed cleanup; never hide the
durable receipt or residual recovery steps. For cleanup-only runs, mark readiness checks and reviews
as not run (already merged), not passed.

## Acceptance

Report **ready** only when:

- intent and diff scope are explicit, nonempty, and unambiguous;
- repository-required deterministic checks passed against unchanged content;
- when behavior changed or repository policy requires tests, applicable tests prove it at appropriate
  repository-defined seams; non-behavioral changes record tests as not applicable rather than inventing
  them;
- review evidence includes both independent model opinions for the required axes, or an explicitly
  disclosed preflight-unavailable single-model result permitted by Two independent review opinions;
- no blocker/high review finding remains from either opinion and every medium finding is dispositioned;
- applicable migration, deployment, integration, and end-to-end requirements are satisfied safely or
  block readiness; multiple PR migrations have a resolved Migration consolidation disposition, with
  unnecessary splits consolidated and retained splits justified;
- visible UI changes have inspected, revision-bound screenshot proof or an explicit capture/attachment
  blocker; missing repository-required or change-critical visual evidence blocks readiness;
- repository-required or available formatting checks pass, or formatting is explicitly not applicable;
  the worktree contains no unreviewed change, and remote SHA matches evidence;
- base drift, conflicts, pending required checks, and unresolved mandatory feedback are absent.

Always report the PR URL, base/head SHAs, commands and outcomes, reviewer dispositions, skipped checks,
and residual risks. Do not claim that draft creation implies readiness.

## Anti-patterns

- Hardcoding one repository's package manager, runtime, scripts, stack, deployment provider, or paths
- Treating optional CI jobs or inferred local conventions as universal merge gates
- Running destructive, production, publish, or migration commands as routine validation
- Rewriting human-authored PR text or creating duplicate PRs
- Broad staging, hiding unrelated work, or silently discarding changes
- Claiming review or validation against content that changed afterward
- Marking a PR ready when required evidence is missing
- Merging outside `pr`'s full-ship or `merge` mode, or cleaning up before GitHub confirms the merge
- Pausing full ship between stages for confirmation, or pushing past a blocker to finish the merge
- Removing a worktree while its dev servers still run, or stopping shared services such as the
  Portless proxy during cleanup
- Reusing a pre-deletion remote-ref predicate after the `remote-deleted` milestone
- Treating an absent remote ref as a changed ref, or reporting a completed receipt milestone as undone
  because a later cleanup step failed
- Copying a temporary merge/cleanup script from another PR instead of deriving phase predicates from
  the current locked receipt
