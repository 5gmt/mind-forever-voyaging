import { appendFileSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { groupForFile, groups } from "../ci-e2e.mjs";
import {
  assertIdentityMatchesExpected,
  assertSafeToken,
  diagnosticMode,
  isPlainObject,
  loadDiagnosticProvenance,
  validateDiagnosticIdentity,
} from "./identity.mjs";
import { formatCaseId } from "./selector.mjs";

export const diagnosticReportSchema = "ci-diagnostic-report-v1";
export const diagnosticReportFileName = "ci-diagnostic-report.json";
export const notAcceptanceReason = "Diagnostic targeted run; never satisfies Full CI acceptance or ci-readiness";

export const playwrightStatuses = new Set(["passed", "failed", "timedout", "interrupted"]);
export const resultStatuses = new Set(["passed", "failed", "timedOut", "skipped", "interrupted"]);
export const testOutcomes = new Set(["passed", "failed", "timedout", "cancelled", "incomplete"]);
export const packOutcomes = new Set(["not-run", "complete", "incomplete", "failed"]);
export const uploadOutcomes = new Set(["not-run", "complete", "incomplete", "failed"]);
export const diagnosticVerdicts = new Set([
  "diagnostic-passed",
  "diagnostic-failed",
  "diagnostic-timedout",
  "diagnostic-cancelled",
  "diagnostic-incomplete",
]);

const requiredReportKeys = [
  "schema",
  "mode",
  "acceptanceEligible",
  "notAcceptanceReason",
  "identity",
  "expected",
  "results",
  "errors",
  "playwrightStatus",
  "durationMs",
  "outcomes",
  "verdict",
  "evaluationReasons",
];

const requiredExpectedCaseKeys = ["id", "specId", "title", "file", "project", "group"];
const requiredResultKeys = [
  "id",
  "specId",
  "title",
  "file",
  "project",
  "group",
  "expectedStatus",
  "status",
  "retry",
  "durationMs",
  "timeoutMs",
  "beforeHooksMs",
  "testBodyMs",
  "afterHooksMs",
  "workerCleanupMs",
  "budgetUsagePct",
  "errors",
  "attachments",
];
const requiredOutcomeKeys = ["exitStatus", "test", "pack", "upload"];
const requiredAttachmentKeys = ["name", "path", "contentType"];

function assertExactKeys(obj, expectedKeys, label) {
  if (!isPlainObject(obj)) {
    throw new Error(`${label} must be a plain object`);
  }
  const expectedSet = new Set(expectedKeys);
  for (const key of expectedKeys) {
    if (!Object.hasOwn(obj, key)) {
      throw new Error(`${label} missing required key: ${key}`);
    }
  }
  for (const key of Object.keys(obj)) {
    if (!expectedSet.has(key)) {
      throw new Error(`${label} contains unexpected key: ${key}`);
    }
  }
}

function assertNonNegativeFiniteOrNull(value, label) {
  if (value === null) return;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be null or a finite non-negative number`);
  }
}

function assertStringArray(value, label) {
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be an array of strings`);
  }
  for (let i = 0; i < value.length; i++) {
    if (typeof value[i] !== "string") {
      throw new Error(`${label}[${i}] must be a string`);
    }
  }
}

export function assertValidDiagnosticReportShape(report) {
  assertExactKeys(report, requiredReportKeys, "diagnosticReport");
  if (report.schema !== diagnosticReportSchema) {
    throw new Error(`diagnosticReport.schema must equal ${diagnosticReportSchema}`);
  }
  if (report.mode !== diagnosticMode) {
    throw new Error(`diagnosticReport.mode must equal ${diagnosticMode}`);
  }
  if (report.acceptanceEligible !== false) {
    throw new Error("diagnosticReport.acceptanceEligible must strictly be false");
  }
  if (report.notAcceptanceReason !== notAcceptanceReason) {
    throw new Error("diagnosticReport.notAcceptanceReason mismatch");
  }

  validateDiagnosticIdentity(report.identity, "diagnosticReport.identity");

  if (typeof report.playwrightStatus !== "string" || !playwrightStatuses.has(report.playwrightStatus)) {
    throw new Error(`Invalid diagnosticReport.playwrightStatus: ${String(report.playwrightStatus)}`);
  }
  assertNonNegativeFiniteOrNull(report.durationMs, "diagnosticReport.durationMs");

  assertExactKeys(report.outcomes, requiredOutcomeKeys, "diagnosticReport.outcomes");
  if (report.outcomes.exitStatus !== null && !Number.isSafeInteger(report.outcomes.exitStatus)) {
    throw new Error("diagnosticReport.outcomes.exitStatus must be null or a safe integer");
  }
  if (typeof report.outcomes.test !== "string" || !testOutcomes.has(report.outcomes.test)) {
    throw new Error(`Invalid diagnosticReport.outcomes.test: ${String(report.outcomes.test)}`);
  }
  if (typeof report.outcomes.pack !== "string" || !packOutcomes.has(report.outcomes.pack)) {
    throw new Error(`Invalid diagnosticReport.outcomes.pack: ${String(report.outcomes.pack)}`);
  }
  if (typeof report.outcomes.upload !== "string" || !uploadOutcomes.has(report.outcomes.upload)) {
    throw new Error(`Invalid diagnosticReport.outcomes.upload: ${String(report.outcomes.upload)}`);
  }

  if (typeof report.verdict !== "string" || !diagnosticVerdicts.has(report.verdict)) {
    throw new Error(`Invalid diagnosticReport.verdict: ${String(report.verdict)}`);
  }

  assertStringArray(report.errors, "diagnosticReport.errors");
  assertStringArray(report.evaluationReasons, "diagnosticReport.evaluationReasons");

  if (!Array.isArray(report.expected)) {
    throw new Error("diagnosticReport.expected must be an array");
  }
  for (let i = 0; i < report.expected.length; i++) {
    const item = report.expected[i];
    const label = `diagnosticReport.expected[${i}]`;
    assertExactKeys(item, requiredExpectedCaseKeys, label);
    for (const field of ["id", "specId", "title", "file", "project", "group"]) {
      if (typeof item[field] !== "string") {
        throw new Error(`${label}.${field} must be a string`);
      }
    }
    assertSafeToken(item.id, `${label}.id`);
    assertSafeToken(item.specId, `${label}.specId`);
    if (!groups.includes(item.group)) {
      throw new Error(`${label}.group is not a known E2E group: ${item.group}`);
    }
  }

  if (!Array.isArray(report.results)) {
    throw new Error("diagnosticReport.results must be an array");
  }
  for (let i = 0; i < report.results.length; i++) {
    const item = report.results[i];
    const label = `diagnosticReport.results[${i}]`;
    assertExactKeys(item, requiredResultKeys, label);
    for (const field of ["id", "specId", "title", "file", "project", "group", "expectedStatus"]) {
      if (typeof item[field] !== "string") {
        throw new Error(`${label}.${field} must be a string`);
      }
    }
    assertSafeToken(item.id, `${label}.id`);
    if (!groups.includes(item.group)) {
      throw new Error(`${label}.group is not a known E2E group: ${item.group}`);
    }
    if (!resultStatuses.has(item.expectedStatus)) {
      throw new Error(`${label}.expectedStatus invalid: ${String(item.expectedStatus)}`);
    }
    if (typeof item.status !== "string" || !resultStatuses.has(item.status)) {
      throw new Error(`${label}.status invalid: ${String(item.status)}`);
    }
    if (!Number.isSafeInteger(item.retry) || item.retry < 0) {
      throw new Error(`${label}.retry must be a non-negative safe integer`);
    }
    if (typeof item.durationMs !== "number" || !Number.isFinite(item.durationMs) || item.durationMs < 0) {
      throw new Error(`${label}.durationMs must be a finite non-negative number`);
    }
    if (typeof item.timeoutMs !== "number" || !Number.isFinite(item.timeoutMs) || item.timeoutMs < 0) {
      throw new Error(`${label}.timeoutMs must be a finite non-negative number`);
    }
    assertNonNegativeFiniteOrNull(item.beforeHooksMs, `${label}.beforeHooksMs`);
    assertNonNegativeFiniteOrNull(item.testBodyMs, `${label}.testBodyMs`);
    assertNonNegativeFiniteOrNull(item.afterHooksMs, `${label}.afterHooksMs`);
    assertNonNegativeFiniteOrNull(item.workerCleanupMs, `${label}.workerCleanupMs`);
    assertNonNegativeFiniteOrNull(item.budgetUsagePct, `${label}.budgetUsagePct`);
    assertStringArray(item.errors, `${label}.errors`);
    if (!Array.isArray(item.attachments)) {
      throw new Error(`${label}.attachments must be an array`);
    }
    for (let j = 0; j < item.attachments.length; j++) {
      const att = item.attachments[j];
      const attLabel = `${label}.attachments[${j}]`;
      assertExactKeys(att, requiredAttachmentKeys, attLabel);
      for (const field of requiredAttachmentKeys) {
        if (typeof att[field] !== "string") {
          throw new Error(`${attLabel}.${field} must be a string`);
        }
      }
    }
  }
  return report;
}

export function evaluateDiagnosticReport(report, { expectedIdentity, requiredExecutionType } = {}) {
  assertValidDiagnosticReportShape(report);
  if (expectedIdentity !== undefined) {
    assertIdentityMatchesExpected(report.identity, expectedIdentity, { requiredExecutionType });
  } else if (requiredExecutionType !== undefined && report.identity.executionType !== requiredExecutionType) {
    throw new Error(
      `diagnosticReport.identity.executionType (${report.identity.executionType}) does not match required ${requiredExecutionType}`,
    );
  }

  const reasons = [];
  const expectedIds = report.expected.map(item => item.id);
  const resultIds = report.results.map(item => item.id);
  const selectedIds = report.identity.selectedIds;

  if (!expectedIds.length) {
    reasons.push("No expected diagnostic cases recorded");
  }
  if (new Set(expectedIds).size !== expectedIds.length) {
    reasons.push("Duplicate expected diagnostic IDs");
  }

  const seenAttemptKeys = new Set();
  let hasDuplicateAttempt = false;
  for (const result of report.results) {
    const attemptKey = `${result.id}#${result.retry}`;
    if (seenAttemptKeys.has(attemptKey)) {
      hasDuplicateAttempt = true;
      reasons.push(`Duplicate result diagnostic ID for retry=${result.retry}: ${result.id}`);
    }
    seenAttemptKeys.add(attemptKey);
  }

  const expectedSet = new Set(expectedIds);
  const selectedSet = new Set(selectedIds);
  const resultSet = new Set(resultIds);

  const missingFromExpected = selectedIds.filter(id => !expectedSet.has(id));
  const leakedInExpected = expectedIds.filter(id => !selectedSet.has(id));
  if (missingFromExpected.length) {
    reasons.push(`Selected IDs missing from expected execution: ${missingFromExpected.join(", ")}`);
  }
  if (leakedInExpected.length) {
    reasons.push(`Unselected IDs leaked into execution: ${leakedInExpected.join(", ")}`);
  }

  const missingResults = expectedIds.filter(id => !resultSet.has(id));
  const unexpectedResults = resultIds.filter(id => !expectedSet.has(id));
  if (missingResults.length) {
    reasons.push(`Missing case results: ${missingResults.join(", ")}`);
  }
  if (unexpectedResults.length) {
    reasons.push(`Unexpected case results: ${unexpectedResults.join(", ")}`);
  }

  for (const result of report.results) {
    if (result.retry !== 0) {
      reasons.push(`Retry is disallowed in diagnostic runs (${result.id}: retry=${result.retry})`);
    }
    if (result.expectedStatus !== "passed") {
      reasons.push(`Case ${result.id} expectedStatus=${result.expectedStatus} (xfail/skip annotations disallowed)`);
    }
    if (result.status !== "passed") {
      reasons.push(`Case ${result.id} status=${result.status}`);
    }
    if (result.errors.length > 0) {
      reasons.push(`Case ${result.id} recorded ${result.errors.length} error(s)`);
    }
  }

  if (report.errors.length > 0) {
    reasons.push(`Runner errors recorded (${report.errors.length})`);
  }
  if (report.playwrightStatus !== "passed") {
    reasons.push(`Overall Playwright run status=${report.playwrightStatus}`);
  }
  if (report.outcomes.exitStatus !== null && report.outcomes.exitStatus !== 0) {
    reasons.push(`Process exitStatus=${report.outcomes.exitStatus}`);
  }

  const hasTimedOut = report.playwrightStatus === "timedout" ||
    report.results.some(result => result.status === "timedOut");
  const hasCancelled = !hasTimedOut && (
    report.playwrightStatus === "interrupted" ||
    report.results.some(result => result.status === "interrupted")
  );
  const hasIncomplete = !expectedIds.length ||
    new Set(expectedIds).size !== expectedIds.length ||
    hasDuplicateAttempt ||
    missingFromExpected.length > 0 ||
    leakedInExpected.length > 0 ||
    missingResults.length > 0 ||
    unexpectedResults.length > 0;

  let testOutcome = "passed";
  let verdict = "diagnostic-passed";
  if (reasons.length > 0) {
    if (hasTimedOut) {
      testOutcome = "timedout";
      verdict = "diagnostic-timedout";
    } else if (hasCancelled) {
      testOutcome = "cancelled";
      verdict = "diagnostic-cancelled";
    } else if (hasIncomplete) {
      testOutcome = "incomplete";
      verdict = "diagnostic-incomplete";
    } else {
      testOutcome = "failed";
      verdict = "diagnostic-failed";
    }
  }

  return {
    verdict,
    testOutcome,
    acceptanceEligible: false,
    completeExecution: !hasIncomplete && !hasCancelled && !hasTimedOut,
    reasons,
  };
}

export function loadDiagnosticReport(dirOrFile, { expectedIdentity, requiredExecutionType } = {}) {
  assertSafeToken(dirOrFile, "diagnosticReportPath");
  const resolved = resolve(dirOrFile);
  let targetPath = resolved;
  const stat = lstatSync(resolved);
  if (stat.isDirectory()) {
    targetPath = join(resolved, diagnosticReportFileName);
    lstatSync(targetPath);
  } else if (!stat.isFile()) {
    throw new Error(`Diagnostic report path is not a regular file: ${targetPath}`);
  }
  if (!lstatSync(targetPath).isFile()) {
    throw new Error(`Diagnostic report path is not a regular file: ${targetPath}`);
  }
  const raw = readFileSync(targetPath, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Corrupt diagnostic report JSON at ${targetPath}: ${error.message}`);
  }
  assertValidDiagnosticReportShape(parsed);
  if (expectedIdentity !== undefined) {
    assertIdentityMatchesExpected(parsed.identity, expectedIdentity, { requiredExecutionType });
  } else if (requiredExecutionType !== undefined && parsed.identity.executionType !== requiredExecutionType) {
    throw new Error(
      `diagnosticReport.identity.executionType (${parsed.identity.executionType}) does not match required ${requiredExecutionType}`,
    );
  }
  return parsed;
}

export function verifyDiagnosticRunArtifacts(outputDir, expectedIdentity, { requiredExecutionType } = {}) {
  const provenance = loadDiagnosticProvenance(outputDir);
  const report = loadDiagnosticReport(outputDir, { expectedIdentity, requiredExecutionType });
  assertIdentityMatchesExpected(provenance, expectedIdentity, { requiredExecutionType });
  assertIdentityMatchesExpected(report.identity, provenance, { requiredExecutionType });
  const evaluation = evaluateDiagnosticReport(report, { expectedIdentity, requiredExecutionType });
  return { provenance, report, evaluation };
}

function extractTitleFromTest(test) {
  const describes = [];
  let cursor = test?.parent;
  let sawSuiteType = false;
  while (cursor) {
    if (typeof cursor.type === "string") {
      sawSuiteType = true;
      if (cursor.type === "describe" && cursor.title) {
        describes.unshift(cursor.title);
      }
    }
    cursor = cursor.parent;
  }
  if (sawSuiteType && typeof test?.title === "string") {
    return [...describes, test.title].join(" > ");
  }
  if (typeof test?.titlePath === "function") {
    return test.titlePath().slice(1).join(" > ");
  }
  return String(test?.title ?? "");
}

function extractStepDurations(testResult) {
  const steps = Array.isArray(testResult?.steps) ? testResult.steps : [];
  const hookMs = title => {
    const found = steps.find(step => step?.category === "hook" && step?.title === title);
    return typeof found?.duration === "number" && Number.isFinite(found.duration) && found.duration >= 0
      ? found.duration
      : null;
  };
  const beforeHooksMs = hookMs("Before Hooks");
  const afterHooksMs = hookMs("After Hooks");
  const workerCleanupMs = hookMs("Worker Cleanup");
  const total = typeof testResult?.duration === "number" && Number.isFinite(testResult.duration) && testResult.duration >= 0
    ? testResult.duration
    : null;
  const testBodyMs = total !== null && beforeHooksMs !== null && afterHooksMs !== null
    ? Math.max(0, total - beforeHooksMs - afterHooksMs)
    : null;
  return { beforeHooksMs, testBodyMs, afterHooksMs, workerCleanupMs };
}

export default class DiagnosticReporter {
  constructor() {
    this.file = resolve(process.env.CI_DIAGNOSTIC_REPORT ?? join("test-results", diagnosticReportFileName));
    let identity = null;
    let identityError = null;
    if (!process.env.CI_DIAGNOSTIC_IDENTITY_JSON) {
      identityError = "Missing CI_DIAGNOSTIC_IDENTITY_JSON environment variable";
    } else {
      try {
        identity = validateDiagnosticIdentity(JSON.parse(process.env.CI_DIAGNOSTIC_IDENTITY_JSON), "envIdentity");
      } catch (error) {
        identityError = `Invalid CI_DIAGNOSTIC_IDENTITY_JSON: ${error.message}`;
      }
    }
    this.report = {
      schema: diagnosticReportSchema,
      mode: diagnosticMode,
      acceptanceEligible: false,
      notAcceptanceReason,
      identity,
      expected: [],
      results: [],
      errors: identityError ? [identityError] : [],
      playwrightStatus: "interrupted",
      durationMs: null,
      outcomes: {
        exitStatus: null,
        test: "incomplete",
        pack: "not-run",
        upload: "not-run",
      },
      verdict: "diagnostic-incomplete",
      evaluationReasons: identityError ? [identityError] : [],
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
      const project = test.parent?.project?.()?.name ?? "";
      return {
        id: formatCaseId(test.id, project),
        specId: test.id,
        title: extractTitleFromTest(test),
        file,
        project,
        group: groupForFile(file),
      };
    });
    this.save();
  }

  onTestEnd(test, result) {
    const project = test.parent?.project?.()?.name ?? "";
    const id = formatCaseId(test.id, project);
    const expected = this.report.expected.find(entry => entry.id === id);
    const steps = extractStepDurations(result);
    const timeoutMs = typeof test.timeout === "number" && Number.isFinite(test.timeout) && test.timeout >= 0
      ? test.timeout
      : 0;
    const durationMs = typeof result.duration === "number" && Number.isFinite(result.duration) && result.duration >= 0
      ? result.duration
      : 0;
    const budgetUsagePct = timeoutMs > 0 ? Number(((durationMs / timeoutMs) * 100).toFixed(2)) : null;
    this.report.results.push({
      id,
      specId: test.id,
      title: expected?.title ?? extractTitleFromTest(test),
      file: expected?.file ?? "",
      project: expected?.project ?? project,
      group: expected?.group ?? "remaining",
      expectedStatus: String(test.expectedStatus ?? "unknown"),
      status: String(result.status ?? "interrupted"),
      retry: result.retry,
      durationMs,
      timeoutMs,
      ...steps,
      budgetUsagePct,
      errors: (result.errors ?? []).map(error => (error.stack ?? error.message ?? String(error)).slice(0, 16000)),
      attachments: (result.attachments ?? []).filter(attachment => attachment.path).map(attachment => ({
        name: String(attachment.name ?? ""),
        path: relative(dirname(this.file), attachment.path).split("\\").join("/"),
        contentType: String(attachment.contentType ?? "application/octet-stream"),
      })),
    });
    this.save();
  }

  onError(error) {
    this.report.errors.push((error?.stack ?? error?.message ?? String(error)).slice(0, 16000));
    this.save();
  }

  onEnd(result) {
    this.report.playwrightStatus = typeof result?.status === "string" ? result.status : "interrupted";
    this.report.durationMs = typeof result?.duration === "number" && Number.isFinite(result.duration) && result.duration >= 0
      ? result.duration
      : null;

    let evaluation;
    try {
      evaluation = evaluateDiagnosticReport(this.report);
    } catch (error) {
      evaluation = {
        verdict: "diagnostic-incomplete",
        testOutcome: "incomplete",
        acceptanceEligible: false,
        completeExecution: false,
        reasons: [error.message],
      };
    }

    this.report.outcomes = {
      ...this.report.outcomes,
      test: evaluation.testOutcome,
    };
    this.report.verdict = evaluation.verdict;
    this.report.evaluationReasons = evaluation.reasons;
    this.save();

    if (process.env.GITHUB_STEP_SUMMARY) {
      const lines = [
        "### Diagnostic Browser Run (NOT Full CI Acceptance)",
        "",
        `Verdict: \`${evaluation.verdict}\` | testOutcome: \`${evaluation.testOutcome}\` | acceptanceEligible: \`false\``,
        "",
        "| Test | Group | Status | Total s | Body s | AfterHooks s | Limit s | Usage |",
        "| --- | --- | --- | ---: | ---: | ---: | ---: | --- |",
      ];
      for (const expected of this.report.expected) {
        const res = this.report.results.find(item => item.id === expected.id);
        const limit = res?.timeoutMs;
        const usage = res?.budgetUsagePct;
        const totalStr = res ? (res.durationMs / 1000).toFixed(1) : "—";
        const bodyStr = res?.testBodyMs !== null && res?.testBodyMs !== undefined ? (res.testBodyMs / 1000).toFixed(1) : "—";
        const afterStr = res?.afterHooksMs !== null && res?.afterHooksMs !== undefined ? (res.afterHooksMs / 1000).toFixed(1) : "—";
        const limitStr = limit > 0 ? (limit / 1000).toFixed(1) : "—";
        const usageStr = usage === null || usage === undefined ? "—" : `${usage.toFixed(1)}%${usage >= 90 ? " NEAR LIMIT" : ""}`;
        lines.push(`| ${expected.title.replaceAll("|", "\\|")} | ${expected.group} | ${res?.status ?? "missing"} | ${totalStr} | ${bodyStr} | ${afterStr} | ${limitStr} | ${usageStr} |`);
      }
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
    }

    if (evaluation.verdict !== "diagnostic-passed") {
      return { status: "failed" };
    }
  }
}
