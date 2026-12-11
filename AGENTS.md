<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Project-specific instructions

## How to read these instructions

- Rules that protect the canonical artifact, runtime authority, observed output, safe fallback, or accessibility are hard guardrails. Do not weaken them unless a task explicitly changes that project-level guarantee and defines acceptance criteria for the change.
- Rules that describe observation, input, or presentation mechanisms are current architectural defaults, not permanent bans on redesign. A task may change a mechanism when that boundary is explicitly in scope, provided the applicable hard guardrails remain intact and these instructions are updated with the new default.
- Commands, CI expectations, dependency and deployment constraints, and branch and review rules describe the repository's current operating procedure. Follow them for ordinary work; when a task changes the workflow, update these instructions in the same change.

## Project context routing

This file defines how agents work in this repository. It does not replace task-specific scope, current project direction, or durable project principles.

- For a well-scoped implementation or review task, use these instructions together with the task's Issue, Pull Request, or design note. Do not load broader project documents by default.
- Read `PROJECT_STATUS.md` when selecting or sequencing work, assessing the current frontier, or updating milestones, CI, implementation, or delivery status.
- Read `PROJECT_CHARTER.md` when interpreting or changing the project's mission, canonical authority, player guarantees, decision priorities, or non-goals.
- Read only the documents selected by these conditions; do not treat the three files as a mandatory reading chain. A task may require both broader documents when both conditions apply.

## Project status maintenance

- The contributor preparing a change owns the corresponding `PROJECT_STATUS.md` update when that change adds or removes implemented player-facing coverage, completes, replaces, or withdraws a milestone, changes the active frontier or execution dependencies, or changes the CI, dependency, or delivery baseline.
- Include the status update in the same pull request. Do not defer it to an unspecified follow-up.
- When an approved issue-only design, audit, or copy decision changes the roadmap or unblocks dependent work, the contributor recording that outcome must either open a documentation pull request before dependent implementation begins or name the exact next pull request that owns the status update.
- In a multi-pull-request milestone, each pull request records its newly delivered coverage when omission would make the status inaccurate. The final integration pull request owns the roll-up from active work to a completed milestone.
- Reviewers must verify that `PROJECT_STATUS.md` matches the reviewed head and target branch. Treat missing, premature, or stale status claims as review findings.
- Update the document's last-verified date (`最終確認日`) only after checking the whole status summary against the current default branch, not merely because the file was touched.
- Keep detailed acceptance criteria, design comparisons, and verification logs in their Issues, Pull Requests, or design notes. `PROJECT_STATUS.md` contains the current summary, work order, and authoritative links.

## Canonical story integrity

- Never modify `public/amfv-r79-s851122.z4` unless a task explicitly requires replacing the canonical release artifact.
- For ordinary application, wrapper, localization, accessibility, testing, and documentation work, its SHA-256 must remain `14e2fd1872c9487e2ca51a7975590358f5ca42a4b439abc39c60b6653511216d`.
- Do not modify the historical ZIL sources under `source/` unless a task explicitly requires historical-source work.
- The canonical Release 79 interpreter remains the authority for game state and parser behavior.

## Current localization architecture

- Unless a task explicitly redesigns the observation boundary, state detection must operate on raw English transcript and status output from the canonical interpreter.
- Localization is a presentation concern. Do not feed localized Japanese text into state detection or other game-state derivation.
- Parser commands sent to Parchment must remain English unless a task explicitly changes the parser architecture.
- Untranslated story output must safely fall back to the original English.
- Do not modify the noncanonical QA story as part of localization work unless explicitly requested.

## Scope discipline

- Before implementation, ensure the task defines its scope, acceptance criteria, existing guarantees, and intentional non-goals. Stop and clarify material ambiguity rather than choosing an architecture implicitly.
- Prefer small, reviewable changes and avoid unrelated refactors.
- Keep translation expansion, canonical-runtime observation, history and recovery semantics, presentation and window architecture, and deployment adaptation separate when practical.
- Preserve existing accessibility and reading-preference behavior when adding alternate presentation layers.
- State whether a change is grounded in runtime-observed fixtures, historical source evidence, or real-browser evidence.

## Dependency and deployment discipline

- Follow the committed `package.json` engine boundary and `.npmrc` policy. Use `scripts/bootstrap-npm.sh` before repository npm commands when the environment's npm is too old.
- Use `npm ci` with the committed lockfile for reproducible installs.
- Pin third-party GitHub Actions to reviewed full commit SHAs, keeping the release tag in an adjacent comment for maintainability.
- Do not add production dependencies unless they are necessary for the requested task.
- Do not modify `package.json` or `package-lock.json` merely for convenience.
- Do not add or replace a deployment adapter, framework, build target, or dependency graph unless deployment work is explicitly in scope.

## Verification

Before completing implementation work, run the applicable checks:

- `npm run lint`
- `npx tsc --noEmit`
- `npm test`

For changes affecting localization presentation, canonical-runtime observation, or layout, run short regressions and the affected browser routes locally and verify the canonical story SHA-256. Run the complete local `npm run test:e2e` only when broad changes or unresolved failures warrant it; it is not a routine prerequisite for submitting a PR. The reviewer dispatches the final Full CI after corrections settle. For layout, status, scrolling, or focus changes, record real-browser observations in addition to automated checks.

Automatic `CI fast` validates workflows and policy and classifies the complete PR or push diff. Markdown under `docs/` and the named root documentation files is explanatory by default. `docs/**/*copy-packet.md` and `docs/test-inputs/**` are executable inputs and require Full verification. Other non-Markdown or unknown paths remain Full. Capture scripts and the unit-test file require Verify. A missing comparison requires Full. When adding a code/test consumer of a document, place it among the executable inputs or update the classification in the same PR. New explanatory documents do not require individual CI registration.

PR updates and target-branch pushes run only the fast part: policy/workflow checks, and for Verify/Full scopes, checksum, lint, type checking, build/unit tests and complete browser enumeration. `ci-fast-gate` success certifies these fast checks only; its summary explicitly reports when Full CI is still required. No browser suite runs automatically after merge.

The reviewer runs the existing `CI` workflow manually on the reviewed PR branch, providing full `head_sha` and `base_sha` inputs. The branch must already include the current target branch. Both the first job and final `ci-gate` reject changed head/base refs. Full `CI` uses `cancel-in-progress: false` on `${{ github.workflow }}-${{ github.ref }}` with the default single-pending queue (`queue` unset while official `rhysd/actionlint` lacks `queue` support): runs on the new config do not cancel an in-progress Full run for the same ref, though a subsequent queued run can still replace an existing pending run, and cancellation suppression is not guaranteed when mixed with runs using older `cancel-in-progress: true` config. `CI fast` keeps `cancel-in-progress: true`. Comment-triggered Full dispatch ([#158](https://github.com/5gmt/mind-forever-voyaging/issues/158), [full-ci-comment-dispatch.md](docs/plans/full-ci-comment-dispatch.md)) is implemented in `.github/workflows/ci-dispatch.yml` (`cancel-in-progress: false`, default single-pending `queue`, separate repository-fixed concurrency group, 10-minute job / 8-minute step limit) and `scripts/ci-dispatch/` with `.github/ci-dispatch-policy.json`, but remains **disabled by default** (`ci-dispatch-state` branch uninitialized; controller fails closed with zero writes and zero dispatches). Manual reviewer `workflow_dispatch` remains the active Full path until C1-4 live API verification, disabled state-branch initialization, and explicitly approved single-PR pilot activation are completed; state-branch creation, activation, and live dispatch probes remain out of scope for ordinary PRs. Full verification requires all ten Chromium groups (church, power, remaining, cinema-desktop, cinema-narrow, home-desktop, home-narrow, transit-desktop, transit-desktop-actions, transit-narrow), with one worker per group and no retries. Every job has a 35-minute limit. The group runner has a 25-minute Playwright global timeout and the browser step a 28-minute limit, reserving time for teardown and evidence. All seven natural Transit cases, including desktop Actions with and without recording, use a 540-second individual limit. R4 removed the interim 660-second exception. The case summary records runtime timeout and elapsed usage, with an advisory warning at 90% or higher. Evidence finalization reports browser acceptance, packing and payload uploads separately while preserving failure exit status. Every natural session remains whole, unknown specs default to remaining, and enumeration rejects omissions/duplicates. Failed, cancelled, missing or unexpectedly skipped jobs never satisfy Full acceptance.

For R4, complete the affected controlled regressions, the applicable local checks, exact-head Fast, and the independent Sol review before Full. Confirm the current head/base and zero commits behind. Work approved using the planned `save_evidence=true` Full for both runner timing and acceptance evidence. The comparable local base was already near its limit, so local completion of all seven routes and local usage below 90% are no longer prerequisites. Keep 80% as the design target and 90% as an advisory. Work reviews CI case and group headroom, teardown, and evidence finalization before milestone acceptance. [R4 timing plan](docs/plans/first-simulation-review.md#時間枠) [Work decision](https://github.com/5gmt/mind-forever-voyaging/pull/144#pullrequestreview-6163820918)

Before merge, run `node scripts/ci-readiness.mjs --pr NUMBER` from this repository (or perform the equivalent documented API checks). It requires current-head/base Full evidence for Full changes, and matching fast evidence for Docs/Verify. Missing, stale, failed or mixed-attempt evidence exits nonzero. Add `--full` when the reviewer requires Full for an otherwise light change. Fast green alone does not authorize a Full-scope merge. The command checks CI readiness, not review approval or ZIP audit completion. This is an operational reviewer gate; this change does not configure GitHub branch protection. Requiring `ci-gate` unconditionally in GitHub would also require Full on documentation-only PRs.

Ordinary PR and push runs upload no artifacts. A reviewer can set `save_evidence=true` on the final Full run to combine whole-suite verification and milestone evidence generation, after checking storage and arranging an audit within one day. Otherwise Full uploads nothing. Audit all ten groups from the same successful run/attempt: first retrieve each index, then every listed payload artifact. Verify GitHub ZIP digests, restore with `scripts/ci-evidence.mjs` and an independently prepared expected identity, and compare every restored `ci-provenance.json` and evidence path. Each data payload is at most 192 MiB; the ZIP transport budget is 256 MiB. Byte-identical files are stored once and restored at every original path. A group may use up to nine payloads plus one index; overflow, missing uploads, missing cases, skips or retries fail acceptance. Full restoration checks attachment closure, required metadata, complete object/part coverage and totals, and the restored provenance/report. Use diagnostic-only `--path` selections to recover exact intact failure files when unrelated cases are incomplete; missing selected files/parts must fail. Diagnostic-only restoration is never milestone acceptance. Hard cancellation or disk exhaustion can still prevent saving. Do not repeat a successful unchanged Full merely to obtain evidence that could have been requested in that run. See [CI operation](docs/ci-operation.md) for dispatch, readiness, and storage procedures.

Manual remote diagnostics use the separate `.github/workflows/ci-diagnostic.yml` (`CI diagnostic`, job `diagnostic-e2e`, `workflow_dispatch`-only, `contents: read`, SHA-pinned actions, `node-version: '22'`, `bootstrap-npm.sh`, `npm ci`) and require `head_sha`, `base_sha`, and one exact `case_selector` with `tier1` fixed (`traceTier: "tier1"`, `packPolicy: "tier1-only"`). It enforces a 20-minute hard job timeout (19-minute operational budget after a 60s unobserved runner-init/teardown margin), 5-minute `Install Chromium` timeout, 12-minute diagnostic step timeout (`--global-timeout-ms 600000`, 1 worker, 0 retries), 1-minute caps on every post-browser step, GNU `timeout --signal=TERM --kill-after=...` subprocess ceilings on every local stage (`browser_gate` 3+2s / `pack` 18+2s / `gate_part_02..03` 3+2s / `finalize` 13+2s / `end_ref` 13+2s / `summary` 8+2s), start/end clean-checkout ref verification (`DIAG_ROOT` kept outside the git workspace), a pre-browser `setup-incomplete` guard reserving derived downstream transition + browser + post-browser tail (`945s`, `setup <= 3m 15s` / `195s` from `job_start`, excluding unobserved pre-job runner init and post-summary teardown while including inter-step gaps in that interval), an immediate `gate --stage browser` re-check (`940s`), derived bottom-up operational post-browser remaining-budget gates (`pack` 215s / `part_01` 195s / `part_02` 200s / `part_03` 190s / `finalize` 115s / `upload_index` 100s / `end_ref` 30s / `summary` 10s, bounded best effort inside the 19m operational envelope), and a preflight scratch-disk check (`128 MiB` safety margin; sampled point-in-time free space, not OS-wide peak disk). Tier-1 packing (`part_01`..`part_03` with `compression-level: 0`, `retention-days: 1`, `if-no-files-found: error`, exact single-file paths verified by pre-upload streaming SHA-256, `< 50 MiB` total reserved budget) and bounded `manifest.json` finalization/upload run after `browser_started=true` failures without `continue-on-error` or silent retries, preserving failure exit status. Summary generation strictly validates independent `expected-identity.json`, provenance/report stored verdicts, regular `manifest.json` size/SHA-256 vs finalized (`finalize-meta.json`) or pre-upload (`pack-meta.json`) phase metadata (refusing pre-upload fallback on finalized paths and leaving pre-upload manifests as `verified-pre-upload` / non-healthy), part receipt step-vs-manifest matches, external `upload_index` syntactic `artifact-id`/`artifact-digest` outputs (`receiptEmbedded: false`), and actual step outcomes without raw JSON fallback, exposes `uniquePackedOriginalBytes`, and separates measured vs subtraction-estimated vs unmeasured (`null`) timings. Diagnostic runs remain `diagnostic-only` (`acceptanceEligible: false`) and never satisfy `scripts/ci-readiness.mjs` or Full CI acceptance. Do not dispatch `.github/workflows/ci-diagnostic.yml` before it exists on `codex/modern-amfv` or without separate M1 owner execution approval, recompute M1 identity at the actual merge head, and distinguish local/fixture verification from unverified remote GitHub runner transport and API ZIP sizes.

Run short controlled and timing regressions before long affected routes and full CI. After reconnecting, confirm the existing session/process and listening port have exited before restarting. Give every local execution a fresh output directory; do not move, rename, or clean an output root while its runner is active. The controlled Restaurant bridge-delivery delay regression is separate from natural milestone evidence.

For regression fixes, preserve evidence in this order when practical:

1. A failing automated test or runtime observation that reproduces the problem
2. Confirmation that the pre-fix state is RED
3. The smallest relevant fix
4. A passing task-specific test or runtime observation (GREEN)
5. The applicable full verification suite and canonical checksum

When automation cannot reproduce a visual, timing, or browser-integration problem, use before/after real-browser observations as RED/GREEN evidence. If an environmental or network limitation blocks a check, run all independent checks and report the limitation separately from code regressions; do not report the blocked check as passing.

## Pull request and review workflow

- Do not commit directly to `codex/modern-amfv` for normal feature or maintenance work.
- Use a task-specific branch with a descriptive ASCII name.
- Keep pull requests draft until implementation, verification, and review are complete.
- Record verification commands and results, runtime observations, known limitations, and the guarantees preserved in the pull request.
- Treat implementation and design/review as separate checkpoints, even when the same person or agent performs both roles.
- Review the runtime evidence, regression coverage, acceptance criteria, and consistency with existing design—not only the textual diff.
- Return missing evidence or guarantees as explicit follow-up work rather than treating the pull request as merge-ready.

Under the repository's current branch-based GitHub workflow, a pull request is merge-ready only when:

- it contains the latest target branch (`behind = 0`);
- GitHub reports it mergeable with no unresolved conflict;
- the checks required for the change pass on the latest head commit and current base, as verified by the CI readiness procedure; and
- its evidence matches the acceptance criteria, preserved guarantees, and known limitations.

If the target branch advances during review, update the branch and rerun the task-specific regression on the new base before merging.

## Milestone review delegation

The owner-approved Sol / Work review split continues from the completed [2041 Transit milestone](docs/plans/2041-transit-fieldwork.md) and CI maintenance PR #135 into the [first Simulation review milestone](docs/plans/first-simulation-review.md) and its planning PR:

- Codex Cloud implements R1–R4, runs verification, fixes findings, and prepares the evidence packet and corresponding plan/status updates. R1 captures the natural formal-review outcome and fixes the character-input/history contract before R2/R3 begin. The R4 contributor owns the final acceptance record and milestone roll-up before handoff.
- Chat-mode Sol reviews ordinary PRs in a session independent of implementation and may merge the planning PR and R1/R2/R3 after the existing merge gates pass. R1 additionally requires Work adoption of the new character-input/history boundary before dependent work begins. R4 also requires Sol's ordinary PR review.
- The designated Astra / ChatGPT Work reviewer performs R4's milestone-wide acceptance and merges the final integration PR after both review checkpoints pass on the final head. Apart from R1's explicit design decision, do not add a Work review to every ordinary PR by default.
- Escalate decisions changing canonical authority, history/recovery/accessibility guarantees, observation/rendering boundaries, the adopted route, or completion criteria to the milestone reviewer; record owner approval for material design changes. Ordinary fixes preserving those boundaries remain with Sol.
- Include head/base SHAs, changes since review, acceptance-to-evidence mapping, current-head CI/artifact links and expiry, unresolved findings, and unverified limitations in handoffs. Review follow-up deltas and affected evidence, broadening only for a concrete risk or base change.
- Carry the accepted Church evidence contract into new checkpoints: measure the final settled state, pair fresh accessibility and PNG with the same checkpoint, and retain actual observations before and after panel interactions. The implementation author verifies local files; Work independently audits the complete set of final passing CI indices and payload ZIPs, including verified restoration of all original files, from one explicitly requested evidence run. Attribute others' audits explicitly and do not require redundant downloads of an unchanged, already-audited artifact.
- Shared GitHub credentials do not make an implementation self-check an independent review. If GitHub disallows self-approval, record the review judgment, reviewed SHA, and reviewer provenance in a COMMENT review.

This remains a milestone-scoped workflow. Review its handoff cost and findings at the milestone close; do not infer unmeasured usage savings. Keep the independent provenance conventions task #44 separate. Existing draft, latest-base, verification, and merge-readiness requirements above still apply.
