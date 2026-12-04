import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { digestFile, indexLimit, packEvidence, recordUploads, restoreEvidence, saveIndex } from "../../scripts/ci-evidence.mjs";
import Reporter, { completeReport } from "../../scripts/ci-e2e-reporter.mjs";

const identity = { repository: "5gmt/mind-forever-voyaging", commit: "a".repeat(40), base: "b".repeat(40), runId: "123", runAttempt: "2", group: "transit-desktop" };
const passing = () => ({ expected: [{ id: "case-1", title: "one" }], results: [{ id: "case-1", status: "passed", retry: 0, durationMs: 10, attachments: [{ path: "case/checkpoint.png" }] }], errors: [], status: "passed" });
async function fixture(t, report = passing()) {
  const dir = await mkdtemp(join(tmpdir(), "amfv-evidence-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const source = join(dir, "source"), dest = join(dir, "bundle");
  await mkdir(join(source, "case/attachments"), { recursive: true });
  const bytes = randomBytes(5000);
  await writeFile(join(source, "case/checkpoint.png"), bytes);
  await writeFile(join(source, "case/attachments/same.png"), bytes);
  await writeFile(join(source, "case/trace.zip"), randomBytes(7000));
  await writeFile(join(source, "case/observations.json"), '{"valid":true}\n');
  await writeFile(join(source, "ci-provenance.json"), JSON.stringify(identity));
  if (report) await writeFile(join(source, "ci-test-report.json"), JSON.stringify(report));
  return { dir, source, dest };

}
function receipts(manifest) {
  return Object.fromEntries(manifest.parts.map((part, i) => [
    `part_${String(i + 1).padStart(2, "0")}`,
    { outcome: "success", outputs: { "artifact-id": String(i + 1), "artifact-digest": part.sha256 } },
  ]));
}
async function packed(t, report) {
  const f = await fixture(t, report);
  f.manifest = await packEvidence(f.source, f.dest, identity, { limit: 2048 });
  return f;
}

test("multipart gzip roundtrip preserves every original file, deduplicating identical attachments", async t => {
  const f = await packed(t);
  assert.equal(f.manifest.packComplete, true, f.manifest.errors.join("\n"));
  assert.equal(f.manifest.testComplete, true);
  assert.ok(f.manifest.parts.length <= 9 && f.manifest.parts.length > 2);
  assert.ok(f.manifest.parts.every(p => p.size <= 2048));
  assert.equal(f.manifest.totals.uniqueFiles, f.manifest.totals.files - 1);
  assert.ok(f.manifest.objects.find(o => o.kind === "diagnostic").slices.length > 1);
  await recordUploads(f.dest, f.manifest, receipts(f.manifest));
  const output = join(f.dir, "restored");
  const result = await restoreEvidence(join(f.dest, "manifest.json"), f.dest, output, identity);
  assert.equal(result.files, f.manifest.entries.length);
  for (const entry of f.manifest.entries) assert.deepEqual(await readFile(join(output, entry.path)), await readFile(join(f.source, entry.path)));
  await assert.rejects(restoreEvidence(join(f.dest, "manifest.json"), f.dest, output, identity), /EEXIST/);
});

test("restoration rejects missing, corrupt and mixed-attempt payloads and identities", async t => {
  const f = await packed(t);
  await recordUploads(f.dest, f.manifest, receipts(f.manifest));
  const index = join(f.dest, "manifest.json"), output = join(f.dir, "restored");
  await assert.rejects(restoreEvidence(index, f.dest, output, { ...identity, runAttempt: "1" }), /Identity mismatch/);
  const file = join(f.dest, f.manifest.parts[0].file);
  const bytes = await readFile(file);
  await rm(file);
  await assert.rejects(restoreEvidence(index, f.dest, output, identity), /ENOENT/);
  await writeFile(file, Buffer.alloc(bytes.length));
  await assert.rejects(restoreEvidence(index, f.dest, output, identity), /Corrupt or mixed/);
  const other = await packEvidence(f.source, join(f.dir, "other"), { ...identity, runAttempt: "1" }, { limit: 2048 });
  assert.equal(other.packComplete, false); // Source provenance cannot be relabelled.
  await writeFile(join(f.source, "ci-provenance.json"), JSON.stringify({ ...identity, runAttempt: "1" }));
  const mixed = await packEvidence(f.source, join(f.dir, "other-attempt"), { ...identity, runAttempt: "1" }, { limit: 2048 });
  await writeFile(file, await readFile(join(f.dir, "other-attempt", mixed.parts[0].file)));
  await assert.rejects(restoreEvidence(index, f.dest, output, identity), /Corrupt or mixed/);
});

test("failed or interrupted runs retain diagnostics but never satisfy acceptance", async t => {
  const report = passing(); report.status = "timedout"; report.results[0].status = "timedOut";
  const f = await packed(t, report);
  await assert.rejects(recordUploads(f.dest, f.manifest, receipts(f.manifest)), /Evidence incomplete/);
  const index = join(f.dest, "manifest.json");
  await assert.rejects(restoreEvidence(index, f.dest, join(f.dir, "bad"), identity), /Not complete acceptance/);
  const result = await restoreEvidence(index, f.dest, join(f.dir, "diagnostics"), identity, { diagnostic: true });
  assert.equal(result.files, 1);
  assert.deepEqual(await readFile(join(f.dir, "diagnostics/case/trace.zip")), await readFile(join(f.source, "case/trace.zip")));
});

test("failed checkpoint geometry and PNG survive acceptance packing overflow", async t => {
  const report = passing(); report.status = "failed"; report.results[0].status = "failed";
  const failure = "test-failed-first-review-success-ja-return";
  const attachments = [`case/attachments/${failure}-01.json`, `case/attachments/${failure}-02.png`];
  report.results[0].attachments.push(...attachments.map(path => ({ path })));
  const f = await fixture(t, report);
  await rm(join(f.source, "case/trace.zip"));
  const geometry = Buffer.from('{"inputId":"line-678","clip":{"top":48,"bottom":722},"visible":false}\n');
  const png = randomBytes(128);
  const files = { [`case/${failure}.json`]: geometry, [`case/${failure}.png`]: png,
    [attachments[0]]: geometry, [attachments[1]]: png };
  const paths = Object.keys(files);
  for (const [path, bytes] of Object.entries(files)) await writeFile(join(f.source, path), bytes);

  const manifest = await packEvidence(f.source, f.dest, identity, { limit: 2048, partCount: 1 });
  assert.equal(manifest.packComplete, false);
  assert.match(manifest.errors.join("\n"), /exceeds 1 payload/);
  assert.deepEqual(manifest.parts.map(({ kind }) => kind), ["diagnostic"]);
  await assert.rejects(recordUploads(f.dest, manifest, receipts(manifest)), /Evidence incomplete/);
  const index = join(f.dest, "manifest.json"), output = join(f.dir, "selected");
  const result = await restoreEvidence(index, f.dest, output, identity, { diagnostic: true, paths });
  assert.deepEqual(result.selectedPaths, paths);
  assert.equal(result.partial, true);
  assert.equal(result.fullInventoryVerified, false);
  for (const path of paths) {
    assert.equal(manifest.entries.find(entry => entry.path === path).kind, "diagnostic");
    assert.deepEqual(await readFile(join(output, path)), await readFile(join(f.source, path)));
    assert.deepEqual(await digestFile(join(output, path)), await digestFile(join(f.source, path)));
  }
  for (const path of ["case/observations.json", "case/checkpoint.png"]) {
    assert.equal(manifest.entries.find(entry => entry.path === path).kind, "acceptance");
  }
  await assert.rejects(restoreEvidence(index, f.dest, join(f.dir, "full"), identity), /Not complete acceptance/);
});

test("missing report and attachment are explicit errors while diagnostics remain packable", async t => {
  const f = await packed(t, null);
  assert.equal(f.manifest.testComplete, false);
  assert.match(f.manifest.errors.join("\n"), /Missing or unreadable test report/);
  assert.ok(f.manifest.objects.some(o => o.kind === "diagnostic"));
  const report = passing(); report.results[0].attachments.push({ path: "case/missing.png" });
  await writeFile(join(f.source, "ci-test-report.json"), JSON.stringify(report));
  const manifest = await packEvidence(f.source, join(f.dir, "missing-attachment"), identity);
  assert.match(manifest.errors.join("\n"), /Missing attachment/);
  await assert.rejects(recordUploads(join(f.dir, "missing-attachment"), manifest, receipts(manifest)), /Evidence incomplete/);
});

test("packing overflow records an incomplete index instead of truncating silently", async t => {
  const f = await fixture(t);
  const manifest = await packEvidence(f.source, f.dest, identity, { limit: 2048, partCount: 1 });
  assert.equal(manifest.packComplete, false);
  assert.match(manifest.errors.join("\n"), /exceeds 1 payload/);
  await assert.rejects(recordUploads(f.dest, manifest, receipts(manifest)), /Evidence incomplete/);
  assert.equal(JSON.parse(await readFile(join(f.dest, "manifest.json"), "utf8")).uploadComplete, false);
});

test("failed, missing and invalid upload receipts leave an incomplete index", async t => {
  const f = await packed(t);
  for (const bad of [undefined, { outcome: "failure" }, { outcome: "success", outputs: {} },
    { outcome: "success", outputs: { "artifact-id": "4", "artifact-digest": "invalid" } }]) {
    const manifest = structuredClone(f.manifest);
    const results = receipts(manifest); results.part_01 = bad;
    await assert.rejects(recordUploads(f.dest, manifest, results), /Evidence incomplete/);
    const saved = JSON.parse(await readFile(join(f.dest, "manifest.json"), "utf8"));
    assert.equal(saved.uploadComplete, false);
    assert.equal(saved.parts[0].uploaded, false);
    assert.match(saved.errors.join("\n"), /Missing or failed upload/);
  }
});

test("untrusted paths, symlinks and restored hash mismatches cannot escape or leave partial acceptance", async t => {
  const f = await packed(t);
  await recordUploads(f.dest, f.manifest, receipts(f.manifest));
  const index = join(f.dest, "manifest.json"), output = join(f.dir, "restored");
  const original = f.manifest.entries[0].path;
  for (const path of ["../escape", "/absolute", "x/../../escape", "C:/file", "x\\escape"]) {
    f.manifest.entries[0].path = path;
    await saveIndex(f.dest, f.manifest);
    await assert.rejects(restoreEvidence(index, f.dest, output, identity), /Unsafe evidence path/);
  }
  f.manifest.entries[0].path = original;
  const object = f.manifest.objects.find(o => o.id === f.manifest.entries[0].object);
  const oldId = object.id;
  object.sha256 = "0".repeat(64);
  object.id = `${object.kind}-${object.sha256}`;
  for (const entry of f.manifest.entries.filter(e => e.object === oldId)) {
    entry.sha256 = object.sha256; entry.object = object.id;
  }
  await saveIndex(f.dest, f.manifest);
  await assert.rejects(restoreEvidence(index, f.dest, output, identity), /Restored file hash mismatch/);
  await assert.rejects(readFile(join(output, original)), /ENOENT/);
  await symlink(join(f.source, "case/trace.zip"), join(f.source, "linked.zip"));
  const unsafe = await packEvidence(f.source, join(f.dir, "symlink"), identity);
  assert.equal(unsafe.packComplete, false);
  assert.match(unsafe.errors.join("\n"), /Unsupported evidence entry/);
});

test("reporter retains incremental missing and failed cases and rejects skip/retry/xfail", async t => {
  const f = await fixture(t);
  const reporter = new Reporter(); reporter.file = join(f.dir, "report.json");
  const fake = id => ({ id, titlePath: () => ["", "chromium", id], location: { file: join(f.dir, "example.spec.ts") }, parent: { project: () => ({ name: "chromium" }) } });
  reporter.onBegin({ rootDir: f.dir }, { allTests: () => [fake("one"), fake("two")] });
  reporter.onTestEnd(fake("one"), { status: "passed", retry: 0, duration: 12, errors: [], attachments: [] });
  let report = JSON.parse(await readFile(reporter.file, "utf8"));
  assert.equal(report.expected.length, 2); assert.equal(report.results.length, 1); assert.equal(completeReport(report), false);
  assert.deepEqual(reporter.onEnd({ status: "passed", duration: 12 }), { status: "failed" });
  report = passing(); assert.equal(completeReport(report), true);
  for (const change of [{ status: "skipped" }, { status: "failed" }, { retry: 1 }, { id: "unexpected" }]) {
    assert.equal(completeReport({ ...report, results: [{ ...report.results[0], ...change }] }), false);
  }
  assert.equal(completeReport({ ...report, results: [...report.results, ...report.results] }), false);
  assert.equal(completeReport({ ...report, errors: ["worker error"] }), false);
  assert.equal(completeReport({ ...report, expected: [], results: [] }), false);
});

test("oversized index is an explicit bounded failure, never a partial acceptance inventory", async t => {
  const f = await packed(t);
  f.manifest.report.errors.push("x".repeat(indexLimit));
  await saveIndex(f.dest, f.manifest);
  const bytes = await readFile(join(f.dest, "manifest.json"));
  assert.ok(bytes.length < indexLimit);
  const index = JSON.parse(bytes);
  assert.equal(index.indexOverflow, true);
  assert.equal(index.packComplete, false);
  assert.equal(index.testComplete, false);
  assert.equal(index.uploadComplete, false);
  assert.match(index.errors[0], /inventory omitted/);
});

test("action pack/finalize preserves a failed browser outcome and publishes bounded slot metadata", async t => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const f = await fixture(t);
  execFileSync("git", ["init", "-q"], { cwd: f.dir });
  execFileSync("git", ["-c", "user.name=CI test", "-c", "user.email=ci@example.invalid", "commit", "--allow-empty", "-qm", "fixture"], { cwd: f.dir });
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: f.dir, encoding: "utf8" }).trim();
  const script = fileURLToPath(new URL("../../scripts/ci-evidence-action.mjs", import.meta.url));
  const { cp } = await import("node:fs/promises");
  for (const scenario of ["success", "failure", "upload-failure"]) {
    const outcome = scenario === "failure" ? "failure" : "success";
    const cwd = join(f.dir, scenario); await mkdir(cwd);
    await cp(f.source, join(cwd, "test-results"), { recursive: true });
    const env = { ...process.env, GITHUB_REPOSITORY: identity.repository, REVIEWED_HEAD: head, REVIEWED_BASE: identity.base,
      GITHUB_RUN_ID: identity.runId, GITHUB_RUN_ATTEMPT: identity.runAttempt, E2E_GROUP: identity.group,
      BROWSER_OUTCOME: outcome, GITHUB_OUTPUT: join(cwd, "outputs"), GITHUB_STEP_SUMMARY: join(cwd, "summary") };
    const pack = spawnSync(process.execPath, [script, "pack"], { cwd, env, encoding: "utf8" });
    assert.equal(pack.status, 0, pack.stderr);
    const manifestPath = join(cwd, "ci-evidence/manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    assert.equal(manifest.identity.commit, head);
    const outputs = await readFile(env.GITHUB_OUTPUT, "utf8");
    assert.ok(outputs.includes(`part_01=${manifest.parts[0].name}`));
    assert.match(outputs, /index=playwright-transit-desktop-123-2-index/);
    const uploads = receipts(manifest);
    if (scenario === "upload-failure") uploads.part_01 = { outcome: "failure" };
    const finalize = spawnSync(process.execPath, [script, "finalize"], { cwd, env: { ...env, UPLOAD_RESULTS: JSON.stringify(uploads) }, encoding: "utf8" });
    assert.equal(finalize.status, scenario === "success" ? 0 : 1, finalize.stderr);
    const saved = JSON.parse(await readFile(manifestPath, "utf8"));
    assert.equal(saved.testComplete, outcome === "success");
    assert.equal(saved.uploadComplete, scenario !== "upload-failure");
    const summary = await readFile(env.GITHUB_STEP_SUMMARY, "utf8");
    const state = `tests=${outcome === "success" ? "passed" : "not accepted"}; packing=complete; payload uploads=${scenario === "upload-failure" ? manifest.parts.length - 1 : manifest.parts.length}/${manifest.parts.length}`;
    assert.ok(summary.includes(state), summary);
    assert.ok(finalize.stdout.includes(state), finalize.stdout);
    if (scenario !== "success") assert.ok(finalize.stderr.includes(state), finalize.stderr);
    if (scenario === "failure") assert.match(summary, /Browser step outcome: failure/);
    if (scenario === "upload-failure") assert.match(summary, /Missing or failed upload/);
  }
});

test("reporter exposes runtime timeout headroom without changing the acceptance verdict", async t => {
  const f = await fixture(t);
  const oldSummary = process.env.GITHUB_STEP_SUMMARY;
  process.env.GITHUB_STEP_SUMMARY = join(f.dir, "budget-summary.md");
  t.after(() => { if (oldSummary === undefined) delete process.env.GITHUB_STEP_SUMMARY; else process.env.GITHUB_STEP_SUMMARY = oldSummary; });
  const reporter = new Reporter(); reporter.file = join(f.dir, "report.json");
  const fake = id => ({ id, timeout: 10000, titlePath: () => ["", "chromium", id], location: { file: join(f.dir, "example.spec.ts") }, parent: { project: () => ({ name: "chromium" }) } });
  reporter.onBegin({ rootDir: f.dir }, { allTests: () => [fake("near-limit")] });
  reporter.onTestEnd(fake("near-limit"), { status: "passed", retry: 0, duration: 9500, errors: [], attachments: [] });
  assert.equal(reporter.onEnd({ status: "passed", duration: 9500 }), undefined);
  let report = JSON.parse(await readFile(reporter.file, "utf8"));
  assert.equal(report.results[0].timeoutMs, 10000);
  assert.equal(completeReport(report), true);
  assert.match(await readFile(process.env.GITHUB_STEP_SUMMARY, "utf8"), /95\.0%.*NEAR LIMIT/);
  reporter.onBegin({ rootDir: f.dir }, { allTests: () => [fake("timed-out")] });
  // A fresh reporter is normally used for each run; reset this unit probe's results.
  reporter.report.results = [];
  reporter.onTestEnd(fake("timed-out"), { status: "timedOut", retry: 0, duration: 12000, errors: [{ message: "test timeout" }], attachments: [] });
  assert.deepEqual(reporter.onEnd({ status: "failed", duration: 12000 }), { status: "failed" });
  report = JSON.parse(await readFile(reporter.file, "utf8"));
  assert.equal(completeReport(report), false);
  assert.match(await readFile(process.env.GITHUB_STEP_SUMMARY, "utf8"), /timedOut.*12\.0.*10\.0.*120\.0%/);
});

async function twoDiagnosticCases(t, overflow = false) {
  const f = await fixture(t);
  await rm(join(f.source, "case/trace.zip"));
  await mkdir(join(f.source, "a-first"));
  await mkdir(join(f.source, "z-later"));
  await writeFile(join(f.source, "a-first/error-context.md"), "first error context\n");
  await writeFile(join(f.source, "a-first/trace.zip"), randomBytes(500));
  await writeFile(join(f.source, "z-later/trace.zip"), randomBytes(5000));
  f.manifest = await packEvidence(f.source, f.dest, identity, { limit: 2048, partCount: overflow ? 1 : 9 });
  return f;
}

test("selected earlier diagnostics survive later packing overflow without becoming acceptance", async t => {
  const f = await twoDiagnosticCases(t, true);
  await assert.rejects(recordUploads(f.dest, f.manifest, receipts(f.manifest)), /Evidence incomplete/);
  const index = join(f.dest, "manifest.json"), paths = ["a-first/trace.zip", "a-first/error-context.md"];
  const output = join(f.dir, "selected");
  const result = await restoreEvidence(index, f.dest, output, identity, { diagnostic: true, paths });
  assert.deepEqual(result.selectedPaths, paths);
  assert.equal(result.fullInventoryVerified, false);
  assert.equal(result.partial, true);
  assert.equal(result.bundleStatus.packComplete, false);
  for (const path of paths) assert.deepEqual(await readFile(join(output, path)), await readFile(join(f.source, path)));
  await assert.rejects(restoreEvidence(index, f.dest, join(f.dir, "broken"), identity, { diagnostic: true, paths: ["z-later/trace.zip"] }), /Invalid evidence object/);
  await assert.rejects(restoreEvidence(index, f.dest, join(f.dir, "full"), identity), /Not complete acceptance/);
});

test("selected diagnostics survive another case's failed or missing payload upload", async t => {
  const f = await twoDiagnosticCases(t);
  const later = f.manifest.objects.find(o => o.id === f.manifest.entries.find(e => e.path === "z-later/trace.zip").object);
  const badName = later.slices.at(-1).part;
  const badIndex = f.manifest.parts.findIndex(p => p.name === badName);
  const intact = structuredClone(f.manifest);
  const results = receipts(f.manifest); results[`part_${String(badIndex + 1).padStart(2, "0")}`] = { outcome: "failure" };
  await assert.rejects(recordUploads(f.dest, f.manifest, results), /Evidence incomplete/);
  await rm(join(f.dest, f.manifest.parts[badIndex].file));
  const index = join(f.dest, "manifest.json"), output = join(f.dir, "selected");
  const selected = await restoreEvidence(index, f.dest, output, identity, { diagnostic: true, paths: ["a-first/trace.zip"] });
  assert.deepEqual(selected.selectedPaths, ["a-first/trace.zip"]);
  assert.equal(selected.bundleStatus.uploadComplete, false);
  assert.deepEqual(await readFile(join(output, "a-first/trace.zip")), await readFile(join(f.source, "a-first/trace.zip")));
  await assert.rejects(restoreEvidence(index, f.dest, join(f.dir, "broken"), identity, { diagnostic: true, paths: ["z-later/trace.zip"] }), /Missing or invalid payload part/);
  await assert.rejects(restoreEvidence(index, f.dest, join(f.dir, "full"), identity), /Not complete acceptance/);
  // Separate transport case: all uploads reportedly succeeded, but one downloaded file is missing.
  await recordUploads(f.dest, intact, receipts(intact));
  await restoreEvidence(index, f.dest, join(f.dir, "downloaded-selection"), identity, { diagnostic: true, paths: ["a-first/trace.zip"] });
  await assert.rejects(restoreEvidence(index, f.dest, join(f.dir, "missing"), identity, { diagnostic: true, paths: ["z-later/trace.zip"] }), /ENOENT/);
  await assert.rejects(restoreEvidence(index, f.dest, join(f.dir, "missing-full"), identity), /ENOENT/);
});

test("strict restore rejects a dropped reported attachment and required metadata", async t => {
  const f = await packed(t);
  await recordUploads(f.dest, f.manifest, receipts(f.manifest));
  for (const path of ["case/checkpoint.png", "ci-provenance.json", "ci-test-report.json"]) {
    const index = structuredClone(f.manifest);
    index.entries = index.entries.filter(e => e.path !== path);
    await saveIndex(f.dest, index);
    await assert.rejects(restoreEvidence(join(f.dest, "manifest.json"), f.dest, join(f.dir, "dropped"), identity), /Missing reported attachment|Missing required metadata/);
  }
});

test("strict restore rejects an orphaned declared payload even if its bytes are not downloaded", async t => {
  const f = await packed(t);
  await recordUploads(f.dest, f.manifest, receipts(f.manifest));
  f.manifest.entries = f.manifest.entries.filter(e => e.kind !== "diagnostic");
  f.manifest.objects = f.manifest.objects.filter(o => o.kind !== "diagnostic");
  await rm(join(f.dest, f.manifest.parts.find(p => p.kind === "diagnostic").file));
  await saveIndex(f.dest, f.manifest);
  await assert.rejects(restoreEvidence(join(f.dest, "manifest.json"), f.dest, join(f.dir, "orphan"), identity), /Orphaned payload part/);
});

test("strict restore verifies embedded provenance and report and cleans failed output", async t => {
  for (const field of ["header", "provenance", "report"]) {
    const f = await fixture(t);
    if (field === "header") await writeFile(join(f.source, "ci-provenance.json"), JSON.stringify({ ...identity, runAttempt: "1" }));
    if (field === "provenance") await writeFile(join(f.source, "ci-provenance.json"), JSON.stringify({ ...identity, unexpected: "not in index identity" }));
    const manifest = await packEvidence(f.source, f.dest, field === "header" ? { ...identity, runAttempt: "1" } : identity, { limit: 2048 });
    await recordUploads(f.dest, manifest, receipts(manifest));
    if (field === "header") {
      // Relabelling only the external manifest must never relabel the original runner data.
      manifest.identity = identity;
    } else if (field === "report") manifest.report.expected[0].title = "different report title";
    await saveIndex(f.dest, manifest);
    const output = join(f.dir, "mismatch");
    await assert.rejects(restoreEvidence(join(f.dest, "manifest.json"), f.dest, output, identity), /provenance mismatch|report mismatch|Payload header mismatch/i);
    await assert.rejects(readFile(join(output, "ci-test-report.json")), /ENOENT/);
  }
});

test("strict restore checks totals, object/part closure, bounds and complete payload ranges", async t => {
  const f = await packed(t);
  await recordUploads(f.dest, f.manifest, receipts(f.manifest));
  const variants = [
    [m => { m.totals.files--; }, /Inventory total mismatch/],
    [m => { m.objects.pop(); }, /Invalid evidence object/],
    [m => { m.parts.pop(); }, /Missing or invalid payload part/],
    [m => { m.objects.push({ ...m.objects[0], id: "orphan" }); }, /Orphaned evidence object/],
    [m => { m.parts[1].file = m.parts[0].file; }, /duplicate file/],
    [m => { m.parts[0].size = 192 * 1024 * 1024 + 1; }, /Missing or invalid payload part/],
    [m => { m.objects[0].slices.push({ ...m.objects[0].slices[0] }); }, /Overlapping/],
    [m => { m.objects[0].slices[0].offset++; m.objects[0].slices[0].length--; }, /unreferenced payload bytes/],
    [m => { m.objects.at(-1).slices.at(-1).length--; }, /Unreferenced payload bytes/],
  ];
  for (const [mutate, error] of variants) {
    const manifest = structuredClone(f.manifest); mutate(manifest);
    await saveIndex(f.dest, manifest);
    await assert.rejects(restoreEvidence(join(f.dest, "manifest.json"), f.dest, join(f.dir, "invalid"), identity), error);
  }
});

test("diagnostic exact-path CLI rejects missing selections, wrong scope, identity and corrupted selected bytes", async t => {
  const { spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const f = await twoDiagnosticCases(t, true);
  await assert.rejects(recordUploads(f.dest, f.manifest, receipts(f.manifest)), /Evidence incomplete/);
  const index = join(f.dest, "manifest.json"), expectedFile = join(f.dir, "identity.json");
  await writeFile(expectedFile, JSON.stringify(identity));
  const script = fileURLToPath(new URL("../../scripts/ci-evidence.mjs", import.meta.url));
  const cli = options => spawnSync(process.execPath, [script, "restore", index, f.dest, join(f.dir, "cli-output"), expectedFile, ...options], { encoding: "utf8" });
  for (const options of [
    ["--path", "a-first/trace.zip"], ["--diagnostic", "--path"], ["--diagnostic", "--unknown"],
    ["--diagnostic", "--path", "missing/trace.zip"], ["--diagnostic", "--path", "case/checkpoint.png"],
    ["--diagnostic", "--path", "a-first/trace.zip", "--path", "a-first/trace.zip"],
    ["--diagnostic", "--path", "../trace.zip"], ["--diagnostic", "--path", "a-first/*.zip"],
  ]) assert.equal(cli(options).status, 1, options.join(" "));
  const options = ["--diagnostic", "--path", "a-first/trace.zip", "--path", "a-first/error-context.md"];
  const valid = cli(options);
  assert.equal(valid.status, 0, valid.stderr);
  const result = JSON.parse(valid.stdout);
  assert.deepEqual(result.selectedPaths, ["a-first/trace.zip", "a-first/error-context.md"]);
  assert.equal(result.fullInventoryVerified, false);
  assert.equal(result.partial, true);
  assert.equal(result.bundleStatus.packComplete, false);
  await rm(join(f.dir, "cli-output"), { recursive: true });
  await writeFile(expectedFile, JSON.stringify({ ...identity, runAttempt: "1" }));
  assert.match(cli(options).stderr, /Identity mismatch/);
  await writeFile(expectedFile, JSON.stringify(identity));
  const partFile = join(f.dest, f.manifest.parts[0].file);
  const bytes = await readFile(partFile); bytes[bytes.length - 1] ^= 1;
  await writeFile(partFile, bytes);
  const corrupt = cli(options);
  assert.equal(corrupt.status, 1); assert.match(corrupt.stderr, /Corrupt or mixed payload/);
  await assert.rejects(readFile(join(f.dir, "cli-output/a-first/trace.zip")), /ENOENT/);
});
