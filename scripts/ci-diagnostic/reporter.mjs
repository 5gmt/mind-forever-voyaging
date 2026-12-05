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

export const reportPhases = new Set(["provisional", "finalized"]);
export const playwrightStatuses = new Set(["passed", "failed", "timedout", "interrupted"]);
export const resultStatuses = new Set(["passed", "failed", "timedOut", "skipped", "interrupted"]);
export const refCheckOutcomes = new Set(["pending", "not-applicable", "passed", "failed"]);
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

const signalPattern = /^SIG[A-Z0-9]+$/;

const requiredReportKeys = [
  "schema",
  "mode",
  "reportPhase",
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
const requiredOutcomeKeys = ["exitStatus", "signal", "refCheck", "refCheckError", "test", "pack", "upload"];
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

function assertSafeRelativePosixPath(value, label) {
  assertSafeToken(value, label);
  if (value.includes("\\") || value.startsWith("/") || value.includes(":")) {
    throw new Error(`Invalid ${label}: must be a relative POSIX path without drive or backslashes`);
  }
  const segments = value.split("/");
  if (segments.some(segment => !segment || segment === "." || segment === "..")) {
    throw new Error(`Invalid ${label}: path segments cannot be empty, '.', or '..'`);
  }
  return value;
}

function assertCaseMetadataConsistent(item, label) {
  assertSafeToken(item.id, `${label}.id`);
  assertSafeToken(item.specId, `${label}.specId`);
  assertSafeToken(item.title, `${label}.title`);
  assertSafeRelativePosixPath(item.file, `${label}.file`);
  if (typeof item.project !== "string") {
    throw new Error(`${label}.project must be a string`);
  }
  if (item.project !== "") {
    assertSafeToken(item.project, `${label}.project`);
  }
  if (!groups.includes(item.group)) {
    throw new Error(`${label}.group is not a known E2E group: ${item.group}`);
  }
  const canonicalId = formatCaseId(item.specId, item.project);
  if (item.id !== canonicalId) {
    throw new Error(`${label}.id (${item.id}) does not match specId/project (${canonicalId})`);
  }
  const expectedGroup = groupForFile(item.file);
  if (item.group !== expectedGroup) {
    throw new Error(`${label}.group (${item.group}) does not match file ${item.file} (expected ${expectedGroup})`);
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
  if (typeof report.reportPhase !== "string" || !reportPhases.has(report.reportPhase)) {
    throw new Error(`Invalid diagnosticReport.reportPhase: ${String(report.reportPhase)}`);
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
  const { exitStatus, signal, refCheck, refCheckError, test, pack, upload } = report.outcomes;
  if (exitStatus !== null && (!Number.isSafeInteger(exitStatus) || exitStatus < 0)) {
    throw new Error("diagnosticReport.outcomes.exitStatus must be null or a non-negative safe integer");
  }
  if (signal !== null && (typeof signal !== "string" || !signalPattern.test(signal))) {
    throw new Error(`Invalid diagnosticReport.outcomes.signal: ${String(signal)}`);
  }
  if (typeof refCheck !== "string" || !refCheckOutcomes.has(refCheck)) {
    throw new Error(`Invalid diagnosticReport.outcomes.refCheck: ${String(refCheck)}`);
  }
  if (refCheck === "failed") {
    assertSafeToken(refCheckError, "diagnosticReport.outcomes.refCheckError");
  } else if (refCheckError !== null) {
    throw new Error("diagnosticReport.outcomes.refCheckError must be null unless refCheck='failed'");
  }
  if (typeof test !== "string" || !testOutcomes.has(test)) {
    throw new Error(`Invalid diagnosticReport.outcomes.test: ${String(test)}`);
  }
  if (typeof pack !== "string" || !packOutcomes.has(pack)) {
    throw new Error(`Invalid diagnosticReport.outcomes.pack: ${String(pack)}`);
  }
  if (typeof upload !== "string" || !uploadOutcomes.has(upload)) {
    throw new Error(`Invalid diagnosticReport.outcomes.upload: ${String(upload)}`);
  }

  if (typeof report.verdict !== "string" || !diagnosticVerdicts.has(report.verdict)) {
    throw new Error(`Invalid diagnosticReport.verdict: ${String(report.verdict)}`);
  }

  if (report.reportPhase === "provisional") {
    if (exitStatus !== null || signal !== null || refCheck !== "pending" || refCheckError !== null) {
      throw new Error("Provisional diagnostic report must keep exitStatus=null, signal=null, refCheck=pending, refCheckError=null");
    }
    if (report.verdict === "diagnostic-passed") {
      throw new Error("Provisional diagnostic report cannot claim verdict=diagnostic-passed");
    }
  } else {
    if ((exitStatus !== null) === (signal !== null)) {
      throw new Error("Finalized diagnostic report must record exactly one of exitStatus or signal");
    }
    if (refCheck === "pending") {
      throw new Error("Finalized diagnostic report cannot leave refCheck=pending");
    }
    if (report.identity.executionType === "local" && refCheck !== "not-applicable") {
      throw new Error(`Local finalized diagnostic report must set refCheck=not-applicable (got ${refCheck})`);
    }
    if (report.identity.executionType === "remote" && refCheck !== "passed" && refCheck !== "failed") {
      throw new Error(`Remote finalized diagnostic report must set refCheck=passed|failed (got ${refCheck})`);
    }
  }

  assertStringArray(report.errors, "diagnosticReport.errors");
  assertStringArray(report.evaluationReasons, "diagnosticReport.evaluationReasons");

  if (!Array.isArray(report.expected)) {
    throw new Error("diagnosticReport.expected must be an array");
  }
  const expectedById = new Map();
  for (let i = 0; i < report.expected.length; i++) {
    const item = report.expected[i];
    const label = `diagnosticReport.expected[${i}]`;
    assertExactKeys(item, requiredExpectedCaseKeys, label);
    for (const field of requiredExpectedCaseKeys) {
      if (typeof item[field] !== "string") {
        throw new Error(`${label}.${field} must be a string`);
      }
    }
    assertCaseMetadataConsistent(item, label);
    if (!expectedById.has(item.id)) {
      expectedById.set(item.id, item);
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
    assertCaseMetadataConsistent(item, label);
    if (!resultStatuses.has(item.expectedStatus)) {
      throw new Error(`${label}.expectedStatus invalid: ${String(item.expectedStatus)}`);
    }
    if (typeof item.status !== "string" || !resultStatuses.has(item.status)) {
      throw new Error(`${label}.status invalid: ${String(item.status)}`);
    }
    const matchingExpected = expectedById.get(item.id);
    if (matchingExpected) {
      for (const field of ["specId", "title", "file", "project", "group"]) {
        if (item[field] !== matchingExpected[field]) {
          throw new Error(
            `${label}.${field} (${JSON.stringify(item[field])}) mismatches expected[${item.id}].${field} (${JSON.stringify(matchingExpected[field])})`,
          );
        }
      }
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

export function evaluateDiagnosticReport(
  report,
  { expectedIdentity, requiredExecutionType, verifyStoredVerdict = true } = {},
) {
  assertValidDiagnosticReportShape(report);
  if (expectedIdentity !== undefined) {
    assertIdentityMatchesExpected(report.identity, expectedIdentity, { requiredExecutionType });
  } else if (requiredExecutionType !== undefined && report.identity.executionType !== requiredExecutionType) {
    throw new Error(
      `diagnosticReport.identity.executionType (${report.identity.executionType}) does not match required ${requiredExecutionType}`,
    );
  }

  const testReasons = [];
  const expectedIds = report.expected.map(item => item.id);
  const resultIds = report.results.map(item => item.id);
  const selectedIds = report.identity.selectedIds;

  if (!expectedIds.length) {
    testReasons.push("No expected diagnostic cases recorded");
  }
  if (new Set(expectedIds).size !== expectedIds.length) {
    testReasons.push("Duplicate expected diagnostic IDs");
  }

  const seenAttemptKeys = new Set();
  let hasDuplicateAttempt = false;
  for (const result of report.results) {
    const attemptKey = `${result.id}#${result.retry}`;
    if (seenAttemptKeys.has(attemptKey)) {
      hasDuplicateAttempt = true;
      testReasons.push(`Duplicate result diagnostic ID for retry=${result.retry}: ${result.id}`);
    }
    seenAttemptKeys.add(attemptKey);
  }

  const expectedSet = new Set(expectedIds);
  const selectedSet = new Set(selectedIds);
  const resultSet = new Set(resultIds);

  const missingFromExpected = selectedIds.filter(id => !expectedSet.has(id));
  const leakedInExpected = expectedIds.filter(id => !selectedSet.has(id));
  if (missingFromExpected.length) {
    testReasons.push(`Selected IDs missing from expected execution: ${missingFromExpected.join(", ")}`);
  }
  if (leakedInExpected.length) {
    testReasons.push(`Unselected IDs leaked into execution: ${leakedInExpected.join(", ")}`);
  }

  const missingResults = expectedIds.filter(id => !resultSet.has(id));
  const unexpectedResults = resultIds.filter(id => !expectedSet.has(id));
  if (missingResults.length) {
    testReasons.push(`Missing case results: ${missingResults.join(", ")}`);
  }
  if (unexpectedResults.length) {
    testReasons.push(`Unexpected case results: ${unexpectedResults.join(", ")}`);
  }

  for (const result of report.results) {
    if (result.retry !== 0) {
      testReasons.push(`Retry is disallowed in diagnostic runs (${result.id}: retry=${result.retry})`);
    }
    if (result.expectedStatus !== "passed") {
      testReasons.push(`Case ${result.id} expectedStatus=${result.expectedStatus} (xfail/skip annotations disallowed)`);
    }
    if (result.status !== "passed") {
      testReasons.push(`Case ${result.id} status=${result.status}`);
    }
    if (result.errors.length > 0) {
      testReasons.push(`Case ${result.id} recorded ${result.errors.length} error(s)`);
    }
  }

  if (report.errors.length > 0) {
    testReasons.push(`Runner errors recorded (${report.errors.length})`);
  }
  if (report.playwrightStatus !== "passed") {
    testReasons.push(`Overall Playwright run status=${report.playwrightStatus}`);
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
  if (testReasons.length > 0) {
    if (hasTimedOut) {
      testOutcome = "timedout";
    } else if (hasCancelled) {
      testOutcome = "cancelled";
    } else if (hasIncomplete) {
      testOutcome = "incomplete";
    } else {
      testOutcome = "failed";
    }
  }

  const finalizationReasons = [];
  const finalized = report.reportPhase === "finalized";
  if (!finalized) {
    finalizationReasons.push("Report is provisional (runner finalization pending)");
  }
  if (report.outcomes.signal !== null) {
    finalizationReasons.push(`Process terminated by signal ${report.outcomes.signal}`);
  }
  if (report.outcomes.exitStatus !== null && report.outcomes.exitStatus !== 0) {
    finalizationReasons.push(`Process exitStatus=${report.outcomes.exitStatus}`);
  }
  if (report.outcomes.refCheck === "failed") {
    finalizationReasons.push(`Remote ref verification failed: ${report.outcomes.refCheckError}`);
  }

  let verdict;
  if (testOutcome === "timedout") {
    verdict = "diagnostic-timedout";
  } else if (testOutcome === "cancelled") {
    verdict = "diagnostic-cancelled";
  } else if (testOutcome === "incomplete") {
    verdict = "diagnostic-incomplete";
  } else if (testOutcome === "failed") {
    verdict = "diagnostic-failed";
  } else if (!finalized) {
    verdict = "diagnostic-incomplete";
  } else if (report.outcomes.signal !== null) {
    verdict = "diagnostic-cancelled";
  } else if (report.outcomes.refCheck === "failed" || report.outcomes.exitStatus !== 0) {
    verdict = "diagnostic-failed";
  } else {
    verdict = "diagnostic-passed";
  }

  const completeExecution = finalized &&
    !hasIncomplete &&
    !hasCancelled &&
    !hasTimedOut &&
    report.outcomes.signal === null &&
    report.outcomes.refCheck !== "failed" &&
    report.outcomes.refCheck !== "pending";

  if (verifyStoredVerdict && finalized) {
    if (report.outcomes.test !== testOutcome) {
      throw new Error(
        `Contradictory stored final outcomes.test: stored=${report.outcomes.test}, recomputed=${testOutcome}`,
      );
    }
    if (report.verdict !== verdict) {
      throw new Error(
        `Contradictory stored final verdict: stored=${report.verdict}, recomputed=${verdict}`,
      );
    }
  }

  return {
    verdict,
    testOutcome,
    finalized,
    acceptanceEligible: false,
    completeExecution,
    reasons: [...testReasons, ...finalizationReasons],
  };
}

export function loadDiagnosticReport(
  dirOrFile,
  { expectedIdentity, requiredExecutionType, verifyStoredVerdict = true } = {},
) {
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
  if (verifyStoredVerdict && parsed.reportPhase === "finalized") {
    evaluateDiagnosticReport(parsed, { expectedIdentity, requiredExecutionType, verifyStoredVerdict: true });
  }
  return parsed;
}

export function verifyDiagnosticRunArtifacts(outputDir, expectedIdentity, { requiredExecutionType } = {}) {
  const provenance = loadDiagnosticProvenance(outputDir);
  const report = loadDiagnosticReport(outputDir, { expectedIdentity, requiredExecutionType });
  assertIdentityMatchesExpected(provenance, expectedIdentity, { requiredExecutionType });
  assertIdentityMatchesExpected(report.identity, provenance, { requiredExecutionType });
  const evaluation = evaluateDiagnosticReport(report, {
    expectedIdentity,
    requiredExecutionType,
    verifyStoredVerdict: true,
  });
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
    this.rootDir = null;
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
      reportPhase: "provisional",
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
        signal: null,
        refCheck: "pending",
        refCheckError: null,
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
    this.rootDir = config.rootDir;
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
    const fallbackFile = this.rootDir && test.location?.file
      ? relative(this.rootDir, test.location.file).split("\\").join("/")
      : "";
    const file = expected?.file ?? fallbackFile;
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
      file,
      project: expected?.project ?? project,
      group: expected?.group ?? (file ? groupForFile(file) : "remaining"),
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
      evaluation = evaluateDiagnosticReport(this.report, { verifyStoredVerdict: false });
    } catch (error) {
      evaluation = {
        verdict: "diagnostic-incomplete",
        testOutcome: "incomplete",
        finalized: false,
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
        `reportPhase: \`${this.report.reportPhase}\` | testOutcome: \`${evaluation.testOutcome}\` | Verdict: \`${evaluation.verdict}\` | acceptanceEligible: \`false\``,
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

    if (evaluation.testOutcome !== "passed") {
      return { status: "failed" };
    }
  }
}
