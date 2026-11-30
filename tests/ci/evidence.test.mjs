import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { indexLimit, packEvidence, recordUploads, restoreEvidence, saveIndex } from "../../scripts/ci-evidence.mjs";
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
  object.sha256 = "0".repeat(64);
  for (const entry of f.manifest.entries.filter(e => e.object === object.id)) entry.sha256 = object.sha256;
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
  for (const outcome of ["success", "failure"]) {
    const cwd = join(f.dir, outcome); await mkdir(cwd);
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
    const finalize = spawnSync(process.execPath, [script, "finalize"], { cwd, env: { ...env, UPLOAD_RESULTS: JSON.stringify(receipts(manifest)) }, encoding: "utf8" });
    assert.equal(finalize.status, outcome === "success" ? 0 : 1, finalize.stderr);
    const saved = JSON.parse(await readFile(manifestPath, "utf8"));
    assert.equal(saved.testComplete, outcome === "success");
    assert.equal(saved.uploadComplete, true);
  }
});
