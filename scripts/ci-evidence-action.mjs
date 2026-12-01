import { execFileSync } from "node:child_process";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { evidenceStatus, packEvidence, recordUploads, saveIndex } from "./ci-evidence.mjs";

const output = resolve("ci-evidence");
if (process.argv[2] === "pack") {
  const identity = {
    repository: process.env.GITHUB_REPOSITORY,
    commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    base: process.env.REVIEWED_BASE,
    runId: process.env.GITHUB_RUN_ID,
    runAttempt: process.env.GITHUB_RUN_ATTEMPT,
    group: process.env.E2E_GROUP,
  };
  if (identity.commit !== process.env.REVIEWED_HEAD) throw new Error("Checked out head differs from reviewed head");
  await mkdir("test-results", { recursive: true });
  await writeFile("test-results/ci-provenance.json", JSON.stringify(identity, null, 2) + "\n");
  const manifest = await packEvidence("test-results", output, identity);
  if (process.env.BROWSER_OUTCOME !== "success") {
    manifest.testComplete = false;
    manifest.errors.push(`Browser step outcome: ${process.env.BROWSER_OUTCOME}`);
  }
  await saveIndex(output, manifest);
  const lines = manifest.parts.map((part, i) => `part_${String(i + 1).padStart(2, "0")}=${part.name}`);
  lines.push(`index=playwright-${identity.group}-${identity.runId}-${identity.runAttempt}-index`);
  await appendFile(process.env.GITHUB_OUTPUT, lines.join("\n") + "\n");
  // Pack errors are deferred until finalize, so diagnostics and the index can upload.
} else if (process.argv[2] === "finalize") {
  const manifest = JSON.parse(await readFile(resolve(output, "manifest.json"), "utf8"));
  try {
    await recordUploads(output, manifest, JSON.parse(process.env.UPLOAD_RESULTS));
  } finally {
    // Record actual upload outcomes even when the browser verdict rejects acceptance.
    const status = evidenceStatus(manifest);
    console.log(`Evidence status: ${status}`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      const totals = manifest.totals;
      const lines = [`### Evidence: ${manifest.identity.group}`, "", status, "",
        "Payload upload success does not imply browser acceptance or a readable original trace ZIP.", "",
        `Files: ${totals.files ?? 0}; distinct contents: ${totals.uniqueFiles ?? 0}.`,
        `Bytes: original ${totals.originalBytes ?? 0}, distinct ${totals.uniqueBytes ?? 0}, packed ${totals.payloadBytes ?? 0}.`,
        `Payload artifacts: ${manifest.parts.length}; plus one index. Retention: 1 day.`, "",
        ...manifest.errors.map(error => `- ${String(error).replaceAll("\n", " ")}`), ""];
      await appendFile(process.env.GITHUB_STEP_SUMMARY, lines.join("\n"));
    }
  }
} else throw new Error("Expected pack or finalize");
