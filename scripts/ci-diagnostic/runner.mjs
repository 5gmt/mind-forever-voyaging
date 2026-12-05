import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isSha } from "../ci-reviewed-ref.mjs";
import {
  assertIdentityMatchesExpected,
  assertSafeToken,
  computeSelectionDigest,
  diagnosticMode,
  diagnosticProvenanceFileName,
  executionTypes,
  extractGitHubActionsContext,
  generateLocalRunId,
  hasControlChar,
  inspectGitState,
  loadDiagnosticProvenance,
  resolveTraceTierSpec,
  validateDiagnosticIdentity,
  verifyRemoteGitRef,
} from "./identity.mjs";
import {
  buildPlaywrightFilterArgs,
  listInventory,
  resolveSelection,
  summarizeInventoryByGroup,
  verifyExactExecutionPlan,
} from "./selector.mjs";
import {
  diagnosticReportFileName,
  evaluateDiagnosticReport,
  loadDiagnosticReport,
  verifyDiagnosticRunArtifacts,
} from "./reporter.mjs";

const playwrightCli = fileURLToPath(new URL("../../node_modules/@playwright/test/cli.js", import.meta.url));
const reporterModulePath = fileURLToPath(new URL("./reporter.mjs", import.meta.url));

export const defaultDiagnosticGlobalTimeoutMs = 10 * 60 * 1000;
export const defaultRepository = "5gmt/mind-forever-voyaging";

function sanitizeSingleLineError(error, fallback) {
  const raw = String(error?.message ?? error ?? "");
  let clean = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    clean += hasControlChar(ch) ? " " : ch;
  }
  const trimmed = clean.replace(/\s+/g, " ").trim();
  return trimmed || fallback;
}

export function parseRunnerArgs(argv, env = process.env) {
  const inGitHubActions = env.GITHUB_ACTIONS === "true";
  const opts = {
    listInventory: false,
    dryRun: false,
    executionType: inGitHubActions ? "remote" : "local",
    executionTypeExplicit: false,
    allowDirty: false,
    strictClean: inGitHubActions,
    groups: [],
    cases: [],
    output: undefined,
    traceTier: "tier1",
    configPath: "playwright.config.ts",
    configExplicit: false,
    head: undefined,
    base: undefined,
    runId: undefined,
    runAttempt: "1",
    repository: defaultRepository,
    workflowRef: undefined,
    workflowPath: undefined,
    headExplicit: false,
    baseExplicit: false,
    runIdExplicit: false,
    runAttemptExplicit: false,
    repositoryExplicit: false,
    workflowRefExplicit: false,
    workflowPathExplicit: false,
    globalTimeoutMs: defaultDiagnosticGlobalTimeoutMs,
  };

  const nextVal = (flag, idx) => {
    if (idx + 1 >= argv.length) {
      throw new Error(`Missing value for ${flag}`);
    }
    return argv[idx + 1];
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--list-inventory") {
      opts.listInventory = true;
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--allow-dirty") {
      opts.allowDirty = true;
    } else if (arg === "--strict-clean") {
      opts.strictClean = true;
    } else if (arg === "--group") {
      opts.groups.push(nextVal(arg, i));
      i++;
    } else if (arg === "--case") {
      opts.cases.push(nextVal(arg, i));
      i++;
    } else if (arg === "--output") {
      opts.output = assertSafeToken(nextVal(arg, i), "--output");
      i++;
    } else if (arg === "--trace-tier") {
      opts.traceTier = assertSafeToken(nextVal(arg, i), "--trace-tier");
      i++;
    } else if (arg === "--execution-type") {
      opts.executionType = assertSafeToken(nextVal(arg, i), "--execution-type");
      opts.executionTypeExplicit = true;
      i++;
    } else if (arg === "--config") {
      opts.configPath = assertSafeToken(nextVal(arg, i), "--config");
      opts.configExplicit = true;
      i++;
    } else if (arg === "--head") {
      opts.head = assertSafeToken(nextVal(arg, i), "--head");
      opts.headExplicit = true;
      i++;
    } else if (arg === "--base") {
      opts.base = assertSafeToken(nextVal(arg, i), "--base");
      opts.baseExplicit = true;
      i++;
    } else if (arg === "--run-id") {
      opts.runId = assertSafeToken(nextVal(arg, i), "--run-id");
      opts.runIdExplicit = true;
      i++;
    } else if (arg === "--run-attempt") {
      opts.runAttempt = assertSafeToken(nextVal(arg, i), "--run-attempt");
      opts.runAttemptExplicit = true;
      i++;
    } else if (arg === "--repository") {
      opts.repository = assertSafeToken(nextVal(arg, i), "--repository");
      opts.repositoryExplicit = true;
      i++;
    } else if (arg === "--workflow-ref") {
      opts.workflowRef = assertSafeToken(nextVal(arg, i), "--workflow-ref");
      opts.workflowRefExplicit = true;
      i++;
    } else if (arg === "--workflow-path") {
      opts.workflowPath = assertSafeToken(nextVal(arg, i), "--workflow-path");
      opts.workflowPathExplicit = true;
      i++;
    } else if (arg === "--global-timeout-ms") {
      const rawTimeout = nextVal(arg, i);
      opts.globalTimeoutMs = Number(rawTimeout);
      if (!Number.isSafeInteger(opts.globalTimeoutMs) || opts.globalTimeoutMs < 1000) {
        throw new Error(`Invalid --global-timeout-ms: ${rawTimeout}`);
      }
      i++;
    } else if (arg === "--pack-policy") {
      throw new Error("--pack-policy cannot be specified independently; traceTier uniquely determines packPolicy");
    } else {
      throw new Error(`Unknown diagnostic runner argument: ${arg}`);
    }
  }

  if (!executionTypes.has(opts.executionType)) {
    throw new Error(`Invalid --execution-type: ${opts.executionType}`);
  }
  if (inGitHubActions && opts.executionType !== "remote") {
    throw new Error("Remote GitHub Actions runs cannot spoof local executionType");
  }
  if (!inGitHubActions && opts.executionType === "remote") {
    throw new Error("Local diagnostic runs cannot spoof remote executionType");
  }

  const tierSpec = resolveTraceTierSpec(opts.traceTier);

  if (opts.executionType === "remote") {
    if (opts.allowDirty) {
      throw new Error("Remote diagnostic execution forbids --allow-dirty");
    }
    if (opts.configExplicit) {
      throw new Error("Remote diagnostic execution forbids custom --config overrides");
    }
    if (!tierSpec.remoteAllowed) {
      throw new Error(`Trace tier ${opts.traceTier} is not permitted in remote diagnostic execution`);
    }
    if (opts.runIdExplicit) {
      throw new Error("Remote diagnostic execution forbids --run-id CLI override (bound to GITHUB_RUN_ID)");
    }
    if (opts.runAttemptExplicit) {
      throw new Error("Remote diagnostic execution forbids --run-attempt CLI override (bound to GITHUB_RUN_ATTEMPT)");
    }
    if (opts.repositoryExplicit) {
      throw new Error("Remote diagnostic execution forbids --repository CLI override (bound to GITHUB_REPOSITORY)");
    }
    if (opts.workflowRefExplicit) {
      throw new Error("Remote diagnostic execution forbids --workflow-ref CLI override (bound to GITHUB_REF)");
    }
    if (opts.workflowPathExplicit) {
      throw new Error("Remote diagnostic execution forbids --workflow-path CLI override (bound to GITHUB_WORKFLOW_REF)");
    }

    const actions = extractGitHubActionsContext(env);
    if (opts.headExplicit && opts.head !== actions.reviewedHead) {
      throw new Error(`Requested --head (${opts.head}) does not match reviewed Actions head (${actions.reviewedHead})`);
    }
    if (opts.baseExplicit && opts.base !== actions.reviewedBase) {
      throw new Error(`Requested --base (${opts.base}) does not match reviewed Actions base (${actions.reviewedBase})`);
    }
    opts.head = actions.reviewedHead;
    opts.base = actions.reviewedBase;
    opts.repository = actions.repository;
    opts.runId = actions.runId;
    opts.runAttempt = actions.runAttempt;
    opts.workflowRef = actions.workflowRef;
    opts.workflowPath = actions.workflowPath;
    opts.strictClean = true;

    const listOnly = opts.listInventory && !opts.groups.length && !opts.cases.length;
    if (!listOnly && (opts.groups.length > 0 || opts.cases.length !== 1)) {
      throw new Error("Remote diagnostic execution initially requires exactly one --case and forbids --group");
    }
  } else {
    if (opts.workflowRefExplicit || opts.workflowRef !== undefined) {
      throw new Error("Local diagnostic execution forbids --workflow-ref");
    }
    if (opts.workflowPathExplicit || opts.workflowPath !== undefined) {
      throw new Error("Local diagnostic execution forbids --workflow-path");
    }
    if (opts.strictClean && opts.allowDirty) {
      throw new Error("Cannot combine --strict-clean with --allow-dirty");
    }
    if (!opts.headExplicit && env.REVIEWED_HEAD) opts.head = env.REVIEWED_HEAD;
    if (!opts.baseExplicit && env.REVIEWED_BASE) opts.base = env.REVIEWED_BASE;
    if (!opts.repositoryExplicit && env.GITHUB_REPOSITORY) opts.repository = env.GITHUB_REPOSITORY;
    opts.runId ??= generateLocalRunId();
  }

  return opts;
}

export function buildDiagnosticIdentity(opts, selection, { gitInfo, env = process.env, cwd = process.cwd() } = {}) {
  const inGitHubActions = env.GITHUB_ACTIONS === "true";
  if (inGitHubActions && opts.executionType !== "remote") {
    throw new Error("Remote GitHub Actions runs cannot build local diagnostic identity");
  }
  if (!inGitHubActions && opts.executionType === "remote") {
    throw new Error("Local runs cannot build remote diagnostic identity");
  }

  const gitState = gitInfo ?? inspectGitState({ cwd, requestedBase: opts.base });
  const actualCheckout = gitState.actualHead;
  let head = opts.head ?? (opts.executionType === "local" ? actualCheckout : undefined);
  let base = opts.base ?? (opts.executionType === "local" ? gitState.base : undefined);
  let repository = opts.repository;
  let runId = String(opts.runId ?? "");
  let runAttempt = String(opts.runAttempt ?? "");
  let workflowRef = null;
  let workflowPath = null;

  if (opts.executionType === "remote") {
    const actions = extractGitHubActionsContext(env);
    if (opts.head !== undefined && opts.head !== actions.reviewedHead) {
      throw new Error(`Remote identity head (${opts.head}) does not match Actions context (${actions.reviewedHead})`);
    }
    if (opts.base !== undefined && opts.base !== actions.reviewedBase) {
      throw new Error(`Remote identity base (${opts.base}) does not match Actions context (${actions.reviewedBase})`);
    }
    if (opts.repository !== actions.repository) {
      throw new Error(`Remote identity repository (${opts.repository}) does not match Actions context (${actions.repository})`);
    }
    if (String(opts.runId) !== actions.runId) {
      throw new Error(`Remote identity runId (${opts.runId}) does not match Actions context (${actions.runId})`);
    }
    if (String(opts.runAttempt) !== actions.runAttempt) {
      throw new Error(`Remote identity runAttempt (${opts.runAttempt}) does not match Actions context (${actions.runAttempt})`);
    }
    if (opts.workflowRef !== actions.workflowRef) {
      throw new Error(`Remote identity workflowRef (${opts.workflowRef}) does not match Actions context (${actions.workflowRef})`);
    }
    if (opts.workflowPath !== actions.workflowPath) {
      throw new Error(`Remote identity workflowPath (${opts.workflowPath}) does not match Actions context (${actions.workflowPath})`);
    }
    head = actions.reviewedHead;
    base = actions.reviewedBase;
    repository = actions.repository;
    runId = actions.runId;
    runAttempt = actions.runAttempt;
    workflowRef = actions.workflowRef;
    workflowPath = actions.workflowPath;
  }

  if (typeof head !== "string" || !isSha(head) || typeof base !== "string" || !isSha(base)) {
    throw new Error("Diagnostic identity requires full 40-character lowercase head and base SHAs");
  }
  if (typeof actualCheckout !== "string" || !isSha(actualCheckout) || actualCheckout !== head) {
    throw new Error(`Checked-out HEAD (${String(actualCheckout)}) differs from requested head (${head})`);
  }

  const worktreeDirty = Boolean(gitState.worktreeDirty);
  const baseIncluded = Boolean(gitState.baseIncluded);

  if (opts.executionType === "remote" || opts.strictClean) {
    if (worktreeDirty) {
      throw new Error("Clean diagnostic mode rejects a dirty git worktree");
    }
    if (!baseIncluded) {
      throw new Error(`Base (${base}) must be an ancestor of head (${head})`);
    }
  } else if (worktreeDirty && !opts.allowDirty) {
    throw new Error("Local dirty git worktree requires explicit --allow-dirty opt-in");
  }

  const tierSpec = resolveTraceTierSpec(opts.traceTier);
  const selectedIds = [...selection.selectedIds].sort();
  const selectionDigest = computeSelectionDigest(selectedIds);

  const identity = {
    schema: "ci-diagnostic-identity-v1",
    mode: diagnosticMode,
    acceptanceEligible: false,
    repository,
    head,
    base,
    actualCheckout,
    baseIncluded,
    worktreeDirty,
    dirtyOptIn: opts.executionType === "local" ? Boolean(opts.allowDirty) : false,
    executionType: opts.executionType,
    runId,
    runAttempt,
    workflowRef,
    workflowPath,
    selectorMode: selection.mode,
    selectedIds,
    selectionCount: selectedIds.length,
    selectionDigest,
    traceTier: tierSpec.traceTier,
    packPolicy: tierSpec.packPolicy,
  };

  return validateDiagnosticIdentity(identity, "diagnosticIdentity");
}

export function createWrapperConfig({
  baseConfigPath,
  rootDir,
  outputDir,
  reporterPath = reporterModulePath,
  traceConfig,
  tempDir,
}) {
  const wrapperPath = join(tempDir, "playwright.diagnostic.config.mjs");
  const resolvedBaseConfig = resolve(baseConfigPath);
  const baseConfigDir = dirname(resolvedBaseConfig);
  const baseConfigUrl = pathToFileURL(resolvedBaseConfig).href;

  const wrapperSource = `import rawBaseConfig from ${JSON.stringify(baseConfigUrl)};
const baseConfig = rawBaseConfig && typeof rawBaseConfig === "object" && rawBaseConfig.default && typeof rawBaseConfig.default === "object" && !("projects" in rawBaseConfig) && !("testDir" in rawBaseConfig) && !("use" in rawBaseConfig)
  ? rawBaseConfig.default
  : rawBaseConfig;
const resolvedRootDir = ${JSON.stringify(rootDir)};
const baseConfigDir = ${JSON.stringify(baseConfigDir)};
const traceConfig = ${JSON.stringify(traceConfig)};
const normalizeServer = srv => ({ ...srv, cwd: srv.cwd ?? baseConfigDir });
const webServer = Array.isArray(baseConfig.webServer)
  ? baseConfig.webServer.map(normalizeServer)
  : baseConfig.webServer ? normalizeServer(baseConfig.webServer) : undefined;
const projects = Array.isArray(baseConfig.projects)
  ? baseConfig.projects.map(project => ({
      ...project,
      use: {
        ...(project.use ?? {}),
        trace: traceConfig,
      },
    }))
  : undefined;
export default {
  ...baseConfig,
  testDir: resolvedRootDir,
  fullyParallel: false,
  forbidOnly: true,
  workers: 1,
  retries: 0,
  outputDir: ${JSON.stringify(outputDir)},
  reporter: [["list"], [${JSON.stringify(reporterPath)}]],
  ...(webServer ? { webServer } : {}),
  ...(projects ? { projects } : {}),
  use: {
    ...(baseConfig.use ?? {}),
    trace: traceConfig,
  },
};
`;
  writeFileSync(wrapperPath, wrapperSource);
  return wrapperPath;
}

export async function runDiagnostic(opts, { env = process.env, cwd = process.cwd(), allowLocalRemote = false } = {}) {
  const inventory = listInventory({ cwd, configPath: opts.configPath });
  if (opts.listInventory && !opts.groups.length && !opts.cases.length) {
    return {
      diagnosticOnly: true,
      acceptanceEligible: false,
      summary: summarizeInventoryByGroup(inventory),
      tests: inventory.tests,
    };
  }

  const selection = resolveSelection(inventory, opts);
  const filterArgs = buildPlaywrightFilterArgs(selection.selectedTests, inventory.rootDir, inventory.tests);
  const verifiedInventory = listInventory({ cwd, configPath: opts.configPath, filters: filterArgs });
  verifyExactExecutionPlan(selection.selectedTests, verifiedInventory);

  let gitInfo;
  if (opts.executionType === "remote") {
    gitInfo = verifyRemoteGitRef({
      env,
      cwd,
      head: opts.head,
      base: opts.base,
      repository: opts.repository,
      runId: opts.runId,
      runAttempt: opts.runAttempt,
      workflowRef: opts.workflowRef,
      workflowPath: opts.workflowPath,
      allowLocalRemote,
    });
  } else {
    gitInfo = inspectGitState({ cwd, requestedBase: opts.base });
  }

  const identity = buildDiagnosticIdentity(opts, selection, { gitInfo, env, cwd });
  const tierSpec = resolveTraceTierSpec(identity.traceTier);

  if (opts.dryRun) {
    return {
      diagnosticOnly: true,
      acceptanceEligible: false,
      dryRun: true,
      identity,
      traceConfig: tierSpec.playwrightTrace,
      packPolicy: tierSpec.packPolicy,
      selectedTests: selection.selectedTests.map(test => ({
        id: test.id,
        file: test.file,
        title: test.title,
        project: test.project,
        group: test.group,
      })),
      filterArgs,
    };
  }

  if (!opts.output) {
    throw new Error("Missing --output NEW_DIR (or pass --dry-run)");
  }
  const outputDir = resolve(cwd, opts.output);
  mkdirSync(outputDir); // Fail closed if directory already exists.

  const provenancePath = join(outputDir, diagnosticProvenanceFileName);
  const reportPath = join(outputDir, diagnosticReportFileName);

  const tempDir = mkdtempSync(join(tmpdir(), "amfv-diag-cfg-"));
  const wrapperConfig = createWrapperConfig({
    baseConfigPath: resolve(cwd, opts.configPath),
    rootDir: inventory.rootDir,
    outputDir,
    traceConfig: tierSpec.playwrightTrace,
    tempDir,
  });

  let rawExitStatus = null;
  let signal = null;
  try {
    // Re-verify exact selection on the generated wrapper config immediately before running Playwright.
    const wrapperInventory = listInventory({ cwd, configPath: wrapperConfig, filters: filterArgs });
    verifyExactExecutionPlan(selection.selectedTests, wrapperInventory);

    const childEnv = {
      ...env,
      CI_DIAGNOSTIC_REPORT: reportPath,
      CI_DIAGNOSTIC_IDENTITY_JSON: JSON.stringify(identity),
    };
    const result = spawnSync(process.execPath, [
      playwrightCli,
      "test",
      "--config",
      wrapperConfig,
      `--global-timeout=${opts.globalTimeoutMs}`,
      ...filterArgs,
    ], { cwd, stdio: "inherit", env: childEnv });
    if (result.error) throw result.error;
    signal = result.signal ?? null;
    rawExitStatus = signal === null ? (result.status ?? 1) : null;
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
    mkdirSync(outputDir, { recursive: true });
    writeFileSync(`${provenancePath}.tmp`, JSON.stringify(identity, null, 2) + "\n");
    renameSync(`${provenancePath}.tmp`, provenancePath);
  }

  let refCheck = "not-applicable";
  let refCheckError = null;
  if (opts.executionType === "remote") {
    try {
      verifyRemoteGitRef({
        env,
        cwd,
        head: identity.head,
        base: identity.base,
        repository: identity.repository,
        runId: identity.runId,
        runAttempt: identity.runAttempt,
        workflowRef: identity.workflowRef,
        workflowPath: identity.workflowPath,
        allowLocalRemote,
      });
      refCheck = "passed";
    } catch (error) {
      refCheck = "failed";
      refCheckError = sanitizeSingleLineError(error, "Remote ref verification failed");
    }
  }

  let report = null;
  let evaluation = null;
  let reportError = null;
  try {
    const provenance = loadDiagnosticProvenance(outputDir);
    assertIdentityMatchesExpected(provenance, identity, { requiredExecutionType: opts.executionType });
    report = loadDiagnosticReport(outputDir, {
      expectedIdentity: identity,
      requiredExecutionType: opts.executionType,
      verifyStoredVerdict: false,
    });
    report.reportPhase = "finalized";
    report.outcomes = {
      ...report.outcomes,
      exitStatus: rawExitStatus,
      signal,
      refCheck,
      refCheckError,
    };
    evaluation = evaluateDiagnosticReport(report, {
      expectedIdentity: identity,
      requiredExecutionType: opts.executionType,
      verifyStoredVerdict: false,
    });
    report.outcomes.test = evaluation.testOutcome;
    report.verdict = evaluation.verdict;
    report.evaluationReasons = evaluation.reasons;
    writeFileSync(`${reportPath}.tmp`, JSON.stringify(report, null, 2) + "\n");
    renameSync(`${reportPath}.tmp`, reportPath);

    const verified = verifyDiagnosticRunArtifacts(outputDir, identity, {
      requiredExecutionType: opts.executionType,
    });
    evaluation = verified.evaluation;
  } catch (error) {
    reportError = sanitizeSingleLineError(error, "Diagnostic report finalization failed");
    evaluation = {
      verdict: "diagnostic-incomplete",
      testOutcome: report?.outcomes?.test ?? "incomplete",
      finalized: false,
      acceptanceEligible: false,
      completeExecution: false,
      reasons: [reportError],
    };
  }

  const outcomes = {
    exitStatus: rawExitStatus,
    signal,
    refCheck: report?.outcomes?.refCheck ?? refCheck,
    refCheckError: report?.outcomes?.refCheckError ?? refCheckError,
    test: evaluation.testOutcome,
    pack: report?.outcomes?.pack ?? "not-run",
    upload: report?.outcomes?.upload ?? "not-run",
  };
  const executionOk = rawExitStatus === 0 &&
    signal === null &&
    evaluation.verdict === "diagnostic-passed" &&
    !reportError;
  const finalExitStatus = executionOk ? 0 : (rawExitStatus !== null && rawExitStatus !== 0 ? rawExitStatus : 1);

  return {
    ok: executionOk,
    executionOk,
    exitStatus: finalExitStatus,
    diagnosticOnly: true,
    acceptanceEligible: false,
    identity,
    outputDir,
    provenancePath,
    reportPath,
    outcomes,
    evaluation,
    ...(refCheckError ? { refError: refCheckError } : {}),
    ...(reportError ? { reportError } : {}),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const opts = parseRunnerArgs(process.argv.slice(2));
    const summary = await runDiagnostic(opts);
    console.log(JSON.stringify(summary, null, 2));
    if (summary.exitStatus && summary.exitStatus !== 0) {
      process.exit(summary.exitStatus);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
