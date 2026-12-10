import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { classifyPaths, detectScope, assertGate, gateSummary } from "../../scripts/ci-scope.mjs";
import { assertPartition, filtersForGroup, groupForFile, groups, groupTimeoutMs } from "../../scripts/ci-e2e.mjs";

test("new explanatory Markdown is light; executable documents and unknown paths remain full", () => {
  assert.equal(classifyPaths(["AGENTS.md", "PROJECT_STATUS.md", "docs/plans/2041-cinema-fieldwork.md"]), "docs"); // #111
  assert.equal(classifyPaths(["docs/cinema-recording-a-design.md", "docs/plans/2041-cinema-fieldwork.md", "PROJECT_STATUS.md"]), "docs"); // #113
  assert.equal(classifyPaths(["scripts/capture-cinema-runtime.mjs", "tests/fixtures/parchment-cinema-runtime-observed.json", "tests/rendered-html.test.mjs"]), "full"); // #112
  assert.equal(classifyPaths(["app/localization.ts", "tests/e2e/church-fieldwork.spec.ts", "docs/church-copy-packet.md"]), "full"); // #107
  for (const path of ["docs/new-contract.md", "docs/cinema-fieldwork-acceptance.md", "docs/plans/new-milestone.md"]) {
    assert.equal(classifyPaths([path]), "docs", path);
  }
  for (const path of ["docs/church-copy-packet.md", "docs/power-station-copy-packet.md", "docs/future-copy-packet.md", "docs/nested/future-copy-packet.md", "docs/test-inputs/example.md", "docs/data.json", "new-root.md", "app/help.md", ".github/workflows/ci.yml", "playwright.config.ts", "package-lock.json", "scripts/ci-scope.mjs"]) {
    assert.equal(classifyPaths(["README.md", path]), "full", path);
  }
  assert.equal(classifyPaths(["README.md", "tests/rendered-html.test.mjs", "scripts/capture-cinema-runtime.mjs"]), "verify");
  assert.equal(classifyPaths([]), "full");
});

test("Git comparison covers the entire PR, push range, deletion and rename", t => {
  const cwd = mkdtempSync(join(tmpdir(), "amfv-ci-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "--quiet");
  git("config", "user.email", "ci@example.invalid");
  git("config", "user.name", "CI test");
  mkdirSync(join(cwd, "docs"));
  writeFileSync(join(cwd, "README.md"), "baseline\n");
  writeFileSync(join(cwd, "docs/church-copy-packet.md"), "contract\n");
  git("add", "."); git("commit", "--quiet", "-m", "baseline");
  const base = git("rev-parse", "HEAD");
  git("mv", "docs/church-copy-packet.md", "docs/church-runtime-evidence.md");
  git("commit", "--quiet", "-m", "rename contract to documentation");
  const previous = git("rev-parse", "HEAD");
  writeFileSync(join(cwd, "README.md"), "last commit is docs only\n");
  git("add", "."); git("commit", "--quiet", "-m", "docs");
  const head = git("rev-parse", "HEAD");
  const pr = detectScope("pull_request", { pull_request: { base: { sha: base }, head: { sha: head } } }, cwd);
  assert.equal(pr.scope, "full");
  assert.ok(pr.paths.includes("docs/church-copy-packet.md"));
  assert.ok(pr.paths.includes("docs/church-runtime-evidence.md"));
  assert.equal(detectScope("push", { before: previous, after: head }, cwd).scope, "docs");
  assert.equal(detectScope("push", { before: base, after: head }, cwd).scope, "full");
  assert.equal(detectScope("push", { before: "0".repeat(40), after: head }, cwd).scope, "full");
  assert.equal(detectScope("push", { before: "1".repeat(40), after: head }, cwd).scope, "full");
});

test("manual runs force full; unknown events cannot silently skip", () => {
  assert.equal(detectScope("workflow_dispatch", {}).scope, "full");
  assert.equal(detectScope("pull_request", {}).scope, "full");
  assert.throws(() => detectScope("unexpected", {}));
});

test("gate rejects failures, cancellation, missing results and unexpected skips", () => {
  for (const [scope, expected] of Object.entries({
    docs: { changes: "success", verify: "skipped", "browser-e2e": "skipped" },
    verify: { changes: "success", verify: "success", "browser-e2e": "skipped" },
    full: { changes: "success", verify: "success", "browser-e2e": "success" },
  })) {
    assert.doesNotThrow(() => assertGate(scope, expected));
    for (const job of Object.keys(expected)) for (const bad of ["failure", "cancelled", undefined, expected[job] === "success" ? "skipped" : "success"]) {
      assert.throws(() => assertGate(scope, { ...expected, [job]: bad }), `${scope} / ${job} / ${bad}`);
    }
  }
  assert.throws(() => assertGate("", {}));
});

test("fast checks can finish without browsers but cannot satisfy the Full gate", () => {
  const results = { changes: "success", verify: "success", "browser-e2e": "skipped" };
  assert.doesNotThrow(() => assertGate("full", results, "fast"));
  assert.throws(() => assertGate("full", results));
  for (const job of ["changes", "verify"]) for (const bad of ["failure", "cancelled", "skipped", undefined]) {
    assert.throws(() => assertGate("full", { ...results, [job]: bad }, "fast"));
  }
  assert.throws(() => assertGate("full", results, "unknown"));
  assert.match(gateSummary("full", "fast", "pull_request"), /FULL CI REQUIRED/);
  assert.doesNotMatch(gateSummary("full", "fast", "push"), /FULL CI REQUIRED/);
  assert.match(gateSummary("full", "fast", "push"), /no post-merge Full/);
});

test("partition covers each test once and includes newly added specs", () => {
  assert.deepEqual(groups, ["church", "power", "remaining", "cinema-desktop", "cinema-narrow", "home-desktop", "home-narrow", "transit-desktop", "transit-desktop-actions", "transit-narrow"]);
  const rootDir = join(tmpdir(), "amfv checkout (test)", "tests", "e2e");
  const expected = {
    "church-fieldwork.spec.ts": "church",
    "power-station-fieldwork.spec.ts": "power",
    "cinema-fieldwork.spec.ts": "cinema-desktop",
    "cinema-narrow.spec.ts": "cinema-narrow",
    "home-fieldwork.spec.ts": "home-desktop",
    "home-narrow.spec.ts": "home-narrow",
    "transit-fieldwork.spec.ts": "transit-desktop",
    "transit-fieldwork-actions.spec.ts": "transit-desktop-actions",
    "transit-narrow.spec.ts": "transit-narrow",
    "restaurant-projection.spec.ts": "remaining",
    "nested/transit-fieldwork.spec.ts": "remaining",
    "Transit-narrow.spec.ts": "remaining",
    "nested/new.spec.ts": "remaining",
  };
  const files = Object.keys(expected);
  const filters = Object.fromEntries(groups.map(group => [group, filtersForGroup(files, group, rootDir)]));
  for (const [file, owner] of Object.entries(expected)) {
    assert.equal(groupForFile(file), owner, file);
    const owners = groups.filter(group => filters[group].some(filter => filter.test(join(rootDir, file))));
    assert.deepEqual(owners, [owner], file);
  }
  assert.ok(filters.remaining.every(filter => !filter.test(join(rootDir, "nested/newXspec.ts"))));
  assert.throws(() => filtersForGroup([], "remaining", rootDir));
  assert.throws(() => filtersForGroup(["new.spec.ts"], "unknown", rootDir));
  const all = [{ id: "a" }, { id: "b" }];
  assert.doesNotThrow(() => assertPartition(all, [[all[0]], [all[1]]]));
  assert.throws(() => assertPartition(all, [[all[0]]]));
  assert.throws(() => assertPartition(all, [[all[0]], [all[0]], [all[1]]]));
});

test("Full CI preserves in-progress runs and contract while Fast CI keeps update cancellation", () => {
  const full = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
  const fast = readFileSync(new URL("../../.github/workflows/ci-fast.yml", import.meta.url), "utf8");
  const fullConcurrency = full.match(/^concurrency:\n((?: {2}.*\n)+)/m)?.[1];
  const fastConcurrency = fast.match(/^concurrency:\n((?: {2}.*\n)+)/m)?.[1];
  assert.ok(fullConcurrency);
  assert.ok(fastConcurrency);
  assert.match(fullConcurrency, /^ {2}group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}$/m);
  assert.match(fullConcurrency, /^ {2}cancel-in-progress: false$/m);
  assert.doesNotMatch(fullConcurrency, /^ {2}queue:/m);
  assert.match(fastConcurrency, /^ {2}group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.event_name \}\}-\$\{\{ github\.event\.pull_request\.number \|\| github\.ref \}\}$/m);
  assert.match(fastConcurrency, /^ {2}cancel-in-progress: true$/m);

  assert.match(full, /^name: CI$/m);
  assert.match(full, /^run-name: Full CI \$\{\{ inputs\.head_sha \}\} \/ \$\{\{ inputs\.base_sha \}\}$/m);
  assert.match(full, /^on:\n {2}workflow_dispatch:\n {4}inputs:\n/m);
  assert.match(full, /^permissions:\n {2}contents: read$/m);
  for (const input of ["head_sha", "base_sha", "save_evidence"]) {
    assert.match(full, new RegExp(`^ {6}${input}:$`, "m"), input);
  }
  const jobsStart = full.indexOf("\njobs:\n");
  assert.ok(jobsStart >= 0);
  const jobsSection = full.slice(jobsStart + "\njobs:\n".length);
  const jobMatches = [...jobsSection.matchAll(/^ {2}([a-z0-9-]+):\n/gm)];
  const jobIds = jobMatches.map(m => m[1]);
  assert.deepEqual(jobIds, ["changes", "verify", "browser-e2e", "ci-gate"]);
  const timeouts = Object.fromEntries(jobMatches.map((m, i) => {
    const start = m.index;
    const end = i + 1 < jobMatches.length ? jobMatches[i + 1].index : jobsSection.length;
    const block = jobsSection.slice(start, end);
    return [m[1], Number(block.match(/^ {4}timeout-minutes: (\d+)$/m)?.[1])];
  }));
  assert.deepEqual(timeouts, { changes: 5, verify: 20, "browser-e2e": 35, "ci-gate": 5 });
});

test("browser budget leaves time for teardown and bounded evidence upload", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
  const browserJob = workflow.match(/^ {2}browser-e2e:\n([\s\S]*?)(?=^ {2}\S)/m)?.[1];
  assert.ok(browserJob);
  const limit = Number(browserJob.match(/^ {4}timeout-minutes: (.+)$/m)?.[1]);
  const stepLimit = Number(browserJob.match(/^ {8}timeout-minutes: (.+)$/m)?.[1]);
  assert.equal(limit, 35);
  assert.ok(groupTimeoutMs / 60000 < stepLimit && stepLimit <= limit - 7);
  const matrix = browserJob.match(/group: \[(.+)\]/)?.[1].split(", ");
  assert.deepEqual(matrix, groups);
  assert.match(browserJob, /if: \$\{\{ !cancelled\(\) && github.event_name == 'workflow_dispatch' && inputs.save_evidence \}\}/);
  assert.match(browserJob, /BROWSER_OUTCOME: \$\{\{ steps.browser.outcome \}\}/);
  assert.doesNotMatch(browserJob, /continue-on-error:/);
});

test("evidence slots preserve failures, pin the uploader and stay within transport bounds", () => {
  const action = readFileSync(new URL("../../.github/actions/upload-evidence/action.yml", import.meta.url), "utf8");
  assert.match(action, /id: pack\n {6}if: \$\{\{ !cancelled\(\) \}\}/);
  const uses = [...action.matchAll(/uses: actions\/upload-artifact@([^ ]+)/g)].map(m => m[1]);
  assert.equal(uses.length, 10); // Nine bounded payloads plus an index.
  assert.ok(uses.every(sha => sha === "043fb46d1a93c77aae656e7c1c64a875d1fc6a0a"));
  for (let i = 1; i <= 9; i++) {
    const key = `part_${String(i).padStart(2, "0")}`;
    assert.ok(action.includes(`id: ${key}\n      if: \${{ !cancelled() && steps.pack.outputs.${key} != '' }}`));
  }
  assert.equal([...action.matchAll(/retention-days: 1/g)].length, 10);
  assert.ok(action.indexOf("finalize") < action.indexOf("Upload evidence index including failures"));
  assert.match(action, /UPLOAD_RESULTS: \$\{\{ toJSON\(steps\) \}\}/);
  assert.doesNotMatch(action, /continue-on-error:/);
});
