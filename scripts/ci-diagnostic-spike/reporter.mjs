// Diagnostic-only Playwright reporter.
// Maps Playwright runtime `test.id` + `projectName` (`${test.id}:${project}`) to match the exact
// `${spec.id}:${test.projectName}` identity produced by `scripts/ci-e2e.mjs` and `selector.mjs`.
import { appendFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { groupForFile } from "../ci-e2e.mjs";

export const diagnosticReportSchema = "diagnostic-spike-v1";
export const notAcceptanceReason = "Diagnostic targeted run; never satisfies Full CI acceptance or ci-readiness";

function extractStepDurations(testResult) {
  const steps = Array.isArray(testResult?.steps) ? testResult.steps : [];
  const hookMs = title => {
    const found = steps.find(step => step?.category === "hook" && step?.title === title);
    return typeof found?.duration === "number" ? found.duration : null;
  };
  const beforeHooksMs = hookMs("Before Hooks");
  const afterHooksMs = hookMs("After Hooks");
  const workerCleanupMs = hookMs("Worker Cleanup");
  const total = typeof testResult?.duration === "number" ? testResult.duration : null;
  const testBodyMs = total !== null && beforeHooksMs !== null && afterHooksMs !== null
    ? Math.max(0, total - beforeHooksMs - afterHooksMs)
    : null;
  return { beforeHooksMs, testBodyMs, afterHooksMs, workerCleanupMs };
}

export function evaluateDiagnosticReport(report) {
  const reasons = [];
  if (!report || typeof report !== "object") {
    return { verdict: "diagnostic-incomplete", acceptanceEligible: false, completeExecution: false, reasons: ["Missing diagnostic report"] };
  }
  if (report.schema !== diagnosticReportSchema) reasons.push(`Unexpected diagnostic report schema: ${report.schema}`);
  if (report.mode !== "diagnostic-only") reasons.push(`Expected mode=diagnostic-only, got ${report.mode}`);
  if (report.acceptanceEligible !== false) reasons.push("Diagnostic report must declare acceptanceEligible=false");
  if (!report.identity || typeof report.identity !== "object") {
    reasons.push("Missing diagnostic report identity");
  } else {
    if (report.identity.mode !== "diagnostic-only") reasons.push(`Identity mode must be diagnostic-only, got ${report.identity.mode}`);
    if (report.identity.acceptanceEligible !== false) reasons.push("Identity must declare acceptanceEligible=false");
  }

  const expectedIds = (report.expected ?? []).map(test => test.id);
  const results = report.results ?? [];
  const resultIds = results.map(result => result.id);

  if (!expectedIds.length) reasons.push("No expected diagnostic cases recorded");
  if (new Set(expectedIds).size !== expectedIds.length) reasons.push("Duplicate expected diagnostic IDs");
  if (new Set(resultIds).size !== resultIds.length) reasons.push("Duplicate result diagnostic IDs");

  const selectedIds = report.identity?.selectedIds;
  if (!Array.isArray(selectedIds) || !selectedIds.length) {
    reasons.push("Missing non-empty identity.selectedIds");
  } else if (new Set(selectedIds).size !== selectedIds.length || selectedIds.some(id => typeof id !== "string" || !id)) {
    reasons.push("Invalid or duplicate identity.selectedIds");
  } else {
    const missingFromExpected = selectedIds.filter(id => !expectedIds.includes(id));
    const unexpectedInExpected = expectedIds.filter(id => !selectedIds.includes(id));
    if (missingFromExpected.length) reasons.push(`Selected IDs missing from run: ${missingFromExpected.join(", ")}`);
    if (unexpectedInExpected.length) reasons.push(`Unselected IDs leaked into run: ${unexpectedInExpected.join(", ")}`);
  }

  const missingResults = expectedIds.filter(id => !resultIds.includes(id));
  const unexpectedResults = resultIds.filter(id => !expectedIds.includes(id));
  if (missingResults.length) reasons.push(`Missing case results: ${missingResults.join(", ")}`);
  if (unexpectedResults.length) reasons.push(`Unexpected case results: ${unexpectedResults.join(", ")}`);

  for (const result of results) {
    if (result.retry !== 0) reasons.push(`Retry is disallowed in diagnostic runs (${result.id}: retry=${result.retry})`);
    if (result.expectedStatus !== "passed") {
      reasons.push(`Case ${result.id} expectedStatus=${result.expectedStatus} (xfail/skip annotations disallowed)`);
    }
    if (result.status !== "passed") reasons.push(`Case ${result.id} status=${result.status}`);
  }
  if (Array.isArray(report.errors) && report.errors.length) {
    reasons.push(`Runner errors recorded (${report.errors.length})`);
  }
  if (report.status !== "passed") reasons.push(`Overall Playwright run status=${report.status}`);

  const hasTimedOut = report.status === "timedout" || results.some(result => result.status === "timedOut");
  const hasIncomplete = !expectedIds.length || !Array.isArray(selectedIds) || !selectedIds.length ||
    missingResults.length > 0 || unexpectedResults.length > 0 ||
    report.status === "interrupted" || expectedIds.length !== selectedIds.length ||
    reasons.some(reason => reason.startsWith("Selected IDs") || reason.startsWith("Unselected IDs"));
  const completeExecution = !hasIncomplete && reasons.every(reason =>
    !reason.startsWith("Missing") && !reason.startsWith("Unexpected") &&
    !reason.startsWith("Selected IDs") && !reason.startsWith("Unselected IDs"));

  let verdict = "diagnostic-passed";
  if (reasons.length) {
    if (hasTimedOut) verdict = "diagnostic-timedout";
    else if (hasIncomplete) verdict = "diagnostic-incomplete";
    else verdict = "diagnostic-failed";
  }
  return {
    verdict,
    acceptanceEligible: false,
    completeExecution,
    reasons,
  };
}

export default class DiagnosticEvidenceReporter {
  constructor() {
    this.file = resolve(process.env.CI_DIAGNOSTIC_REPORT ?? "test-results/ci-diagnostic-report.json");
    let identity = null;
    if (process.env.CI_DIAGNOSTIC_IDENTITY_JSON) {
      identity = JSON.parse(process.env.CI_DIAGNOSTIC_IDENTITY_JSON);
    }
    this.report = {
      schema: diagnosticReportSchema,
      mode: "diagnostic-only",
      acceptanceEligible: false,
      notAcceptanceReason,
      identity,
      expected: [],
      results: [],
      errors: [],
      status: "interrupted",
      durationMs: null,
      verdict: "diagnostic-incomplete",
    };
  }

  save() {
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.report, null, 2) + "\n");
    renameSync(`${this.file}.tmp`, this.file);
  }

  onBegin(config, suite) {
    this.report.expected = suite.allTests().map(test => {
      const file = relative(config.rootDir, test.location.file).split("\\").join("/");
      const project = test.parent.project()?.name ?? "";
      return {
        id: `${test.id}:${project}`,
        specId: test.id,
        title: test.titlePath().slice(1).join(" > "),
        file,
        project,
        group: groupForFile(file),
      };
    });
    this.save();
  }

  onTestEnd(test, result) {
    const steps = extractStepDurations(result);
    const budgetUsagePct = test.timeout > 0 ? Number(((result.duration / test.timeout) * 100).toFixed(2)) : null;
    const project = test.parent.project()?.name ?? "";
    const id = `${test.id}:${project}`;
    const expected = this.report.expected.find(entry => entry.id === id);
    this.report.results.push({
      id,
      specId: test.id,
      title: expected?.title ?? test.titlePath().slice(1).join(" > "),
      file: expected?.file ?? "",
      project: expected?.project ?? project,
      group: expected?.group ?? "remaining",
      expectedStatus: test.expectedStatus,
      status: result.status,
      retry: result.retry,
      durationMs: result.duration,
      timeoutMs: test.timeout,
      budgetUsagePct,
      ...steps,
      errors: result.errors.map(error => (error.stack ?? error.message ?? String(error)).slice(0, 16000)),
      attachments: result.attachments.filter(attachment => attachment.path).map(attachment => ({
        name: attachment.name,
        path: relative(dirname(this.file), attachment.path).split("\\").join("/"),
        contentType: attachment.contentType,
      })),
    });
    this.save();
  }

  onError(error) {
    this.report.errors.push((error.stack ?? error.message ?? String(error)).slice(0, 16000));
    this.save();
  }

  onEnd(result) {
    this.report.status = result.status;
    this.report.durationMs = result.duration;
    const evaluation = evaluateDiagnosticReport(this.report);
    this.report.verdict = evaluation.verdict;
    this.report.evaluationReasons = evaluation.reasons;
    this.save();

    if (process.env.GITHUB_STEP_SUMMARY) {
      const lines = [
        "### Diagnostic Browser Run (NOT Full CI Acceptance)",
        "",
        `Verdict: \`${evaluation.verdict}\` | acceptanceEligible: \`false\``,
        "",
        "| Test | Group | Status | Total s | Body s | AfterHooks s | Limit s | Usage |",
        "| --- | --- | --- | ---: | ---: | ---: | ---: | --- |",
      ];
      for (const expected of this.report.expected) {
        const res = this.report.results.find(item => item.id === expected.id);
        const limit = res?.timeoutMs;
        const usage = res?.budgetUsagePct;
        lines.push(`| ${expected.title.replaceAll("|", "\\|")} | ${expected.group} | ${res?.status ?? "missing"} | ${res ? (res.durationMs / 1000).toFixed(1) : "—"} | ${res?.testBodyMs !== null && res?.testBodyMs !== undefined ? (res.testBodyMs / 1000).toFixed(1) : "—"} | ${res?.afterHooksMs !== null && res?.afterHooksMs !== undefined ? (res.afterHooksMs / 1000).toFixed(1) : "—"} | ${limit > 0 ? (limit / 1000).toFixed(1) : "—"} | ${usage === null || usage === undefined ? "—" : `${usage.toFixed(1)}%${usage >= 90 ? " NEAR LIMIT" : ""}`} |`);
      }
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
    }

    if (evaluation.verdict !== "diagnostic-passed") return { status: "failed" };
  }
}
