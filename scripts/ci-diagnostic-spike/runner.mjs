import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isSha, targetBranch } from "../ci-reviewed-ref.mjs";
import {
  buildPlaywrightFilterArgs,
  listInventory,
  resolveSelection,
  summarizeInventoryByGroup,
  verifyExactExecutionPlan,
} from "./selector.mjs";
import {
  computeSelectionDigest,
  packDiagnosticEvidence,
  packPolicies,
  triageTotalLimitDefault,
} from "./evidence.mjs";
import { evaluateDiagnosticReport } from "./reporter.mjs";

const playwrightCli = resolve("node_modules/@playwright/test/cli.js");
export const diagnosticTiers = new Set(["tier1", "tier2-lite", "tier2-screens", "tier3-full"]);
export const defaultDiagnosticGlobalTimeoutMs = 14 * 60 * 1000;

export function playwrightTraceConfigForTier(traceTier) {
  if (!diagnosticTiers.has(traceTier)) throw new Error(`Unknown diagnostic trace tier: ${traceTier}`);
  if (traceTier === "tier1") return "off";
  if (traceTier === "tier2-lite") return { mode: "retain-on-failure", screenshots: false, snapshots: false, sources: true, attachments: false };
  if (traceTier === "tier2-screens") return { mode: "retain-on-failure", screenshots: true, snapshots: false, sources: true, attachments: false };
  return "retain-on-failure";
}

export function defaultPackPolicyForTier(traceTier) {
  if (traceTier === "tier1") return "tier1-only";
  if (traceTier === "tier2-lite" || traceTier === "tier2-screens") return "tier1+bounded";
  return "all";
}

export function parseRunnerArgs(argv) {
  const opts = {
    listInventory: false,
    dryRun: false,
    strictClean: process.env.GITHUB_ACTIONS === "true",
    groups: [],
    cases: [],
    output: undefined,
    packDir: undefined,
    packPolicy: undefined,
    traceTier: "tier1",
    configPath: "playwright.config.ts",
    head: process.env.REVIEWED_HEAD ?? process.env.GITHUB_SHA,
    base: process.env.REVIEWED_BASE,
    runId: process.env.GITHUB_RUN_ID ?? "0",
    runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? "1",
    repository: process.env.GITHUB_REPOSITORY ?? "5gmt/mind-forever-voyaging",
    globalTimeoutMs: defaultDiagnosticGlobalTimeoutMs,
    triageTotalLimit: triageTotalLimitDefault,
    maxTotalPayloadBytes: null,
  };
  const nextVal = (flag, idx) => {
    if (idx + 1 >= argv.length) throw new Error(`Missing value for ${flag}`);
    return argv[idx + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--list-inventory") opts.listInventory = true;
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--strict-clean") opts.strictClean = true;
    else if (arg === "--group") { opts.groups.push(nextVal(arg, i)); i++; }
    else if (arg === "--case") { opts.cases.push(nextVal(arg, i)); i++; }
    else if (arg === "--output") { opts.output = nextVal(arg, i); i++; }
    else if (arg === "--pack-dir") { opts.packDir = nextVal(arg, i); i++; }
    else if (arg === "--pack-policy") { opts.packPolicy = nextVal(arg, i); i++; }
    else if (arg === "--trace-tier") { opts.traceTier = nextVal(arg, i); i++; }
    else if (arg === "--config") { opts.configPath = nextVal(arg, i); i++; }
    else if (arg === "--head") { opts.head = nextVal(arg, i); i++; }
    else if (arg === "--base") { opts.base = nextVal(arg, i); i++; }
    else if (arg === "--run-id") { opts.runId = nextVal(arg, i); i++; }
    else if (arg === "--run-attempt") { opts.runAttempt = nextVal(arg, i); i++; }
    else if (arg === "--repository") { opts.repository = nextVal(arg, i); i++; }
    else if (arg === "--global-timeout-ms") {
      opts.globalTimeoutMs = Number(nextVal(arg, i));
      if (!Number.isSafeInteger(opts.globalTimeoutMs) || opts.globalTimeoutMs < 1000) {
        throw new Error(`Invalid --global-timeout-ms: ${argv[i + 1]}`);
      }
      i++;
    } else if (arg === "--triage-total-limit") {
      opts.triageTotalLimit = Number(nextVal(arg, i));
      if (!Number.isSafeInteger(opts.triageTotalLimit) || opts.triageTotalLimit < 1024) {
        throw new Error(`Invalid --triage-total-limit: ${argv[i + 1]}`);
      }
      i++;
    } else if (arg === "--max-total-payload-bytes") {
      opts.maxTotalPayloadBytes = Number(nextVal(arg, i));
      if (!Number.isSafeInteger(opts.maxTotalPayloadBytes) || opts.maxTotalPayloadBytes < 1024) {
        throw new Error(`Invalid --max-total-payload-bytes: ${argv[i + 1]}`);
      }
      i++;
    } else {
      throw new Error(`Unknown runner option: ${arg}`);
    }
  }
  if (!diagnosticTiers.has(opts.traceTier)) throw new Error(`Unknown --trace-tier: ${opts.traceTier}`);
  opts.packPolicy ??= defaultPackPolicyForTier(opts.traceTier);
  if (!packPolicies.has(opts.packPolicy)) throw new Error(`Unknown --pack-policy: ${opts.packPolicy}`);
  return opts;
}

function readLocalGitInfo(requestedBase) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const actualHead = git("rev-parse", "HEAD");
  let base = requestedBase;
  if (!base) {
    try { base = git("rev-parse", `origin/${targetBranch}`); }
    catch { base = git("rev-parse", targetBranch); }
  }
  let baseIncluded = false;
  if (isSha(base)) {
    try { git("merge-base", "--is-ancestor", base, actualHead); baseIncluded = true; }
    catch { baseIncluded = false; }
  }
  const porcelain = git("status", "--porcelain");
  return {
    actualHead,
    base,
    baseIncluded,
    worktreeDirty: porcelain.length > 0,
  };
}

export function buildDiagnosticIdentity(opts, selection, { gitInfo } = {}) {
  const gitState = gitInfo ?? readLocalGitInfo(opts.base);
  const actualHead = gitState.actualHead;
  const commit = opts.head ?? actualHead;
  const base = opts.base ?? gitState.base;

  if (!isSha(commit) || !isSha(base)) throw new Error("Diagnostic runner requires full 40-char head and base SHAs");
  if (!isSha(actualHead) || commit !== actualHead) {
    throw new Error(`Checked out HEAD (${actualHead}) differs from requested --head (${commit})`);
  }
  if (opts.strictClean && gitState.worktreeDirty) {
    throw new Error("Strict diagnostic mode rejects dirty git worktree");
  }
  if (opts.strictClean && !gitState.baseIncluded) {
    throw new Error(`Strict diagnostic mode requires base (${base}) to be an ancestor of HEAD (${commit})`);
  }

  const scopeSlug = selection.mode === "group" && selection.selectedGroups.length === 1
    ? selection.selectedGroups[0]
    : `${selection.mode}-${selection.selectedIds.length}cases`;
  const selectionDigest = computeSelectionDigest(selection.selectedIds);
  return {
    repository: opts.repository,
    commit,
    base,
    baseIncluded: Boolean(gitState.baseIncluded),
    worktreeDirty: Boolean(gitState.worktreeDirty),
    runId: String(opts.runId),
    runAttempt: String(opts.runAttempt),
    scope: scopeSlug,
    selectorMode: selection.mode,
    selectedGroups: selection.selectedGroups,
    selectedCases: selection.selectedCases,
    selectedIds: selection.selectedIds,
    selectionCount: selection.selectedIds.length,
    selectionDigest,
    traceTier: opts.traceTier,
    mode: "diagnostic-only",
    acceptanceEligible: false,
    localExecution: !process.env.GITHUB_ACTIONS,
  };
}

export async function runDiagnostic(opts) {
  const inventory = listInventory({ configPath: opts.configPath });
  if (opts.listInventory && !opts.groups.length && !opts.cases.length) {
    return {
      diagnosticOnly: true,
      acceptanceEligible: false,
      summary: summarizeInventoryByGroup(inventory),
      tests: inventory.tests,
    };
  }

  const selection = resolveSelection(inventory, opts);
  const filterArgs = buildPlaywrightFilterArgs(selection.selectedTests, inventory.rootDir);
  const verifiedInventory = listInventory({ configPath: opts.configPath, filters: filterArgs });
  verifyExactExecutionPlan(selection.selectedTests, verifiedInventory);

  const identity = buildDiagnosticIdentity(opts, selection);
  if (opts.dryRun) {
    return {
      diagnosticOnly: true,
      acceptanceEligible: false,
      dryRun: true,
      identity,
      traceConfig: playwrightTraceConfigForTier(opts.traceTier),
      packPolicy: opts.packPolicy,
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

  if (!opts.output) throw new Error("Missing --output NEW_DIR (or pass --dry-run)");
  const outputDir = resolve(opts.output);
  mkdirSync(outputDir); // Fail closed if directory already exists.

  const provenancePath = join(outputDir, "ci-diagnostic-provenance.json");
  const reportPath = join(outputDir, "ci-diagnostic-report.json");

  const tempDir = mkdtempSync(join(tmpdir(), "amfv-diag-cfg-"));
  const wrapperConfig = join(tempDir, "playwright.diagnostic.config.mjs");
  const baseConfigDir = dirname(resolve(opts.configPath));
  const baseUrl = pathToFileURL(resolve(opts.configPath)).href;
  const reporterPath = resolve("scripts/ci-diagnostic-spike/reporter.mjs");
  const traceConfig = playwrightTraceConfigForTier(opts.traceTier);

  const wrapperSource = `import baseConfig from ${JSON.stringify(baseUrl)};
const resolvedRootDir = ${JSON.stringify(inventory.rootDir)};
const baseConfigDir = ${JSON.stringify(baseConfigDir)};
const normalizeServer = srv => ({ ...srv, cwd: srv.cwd ?? baseConfigDir });
const webServer = Array.isArray(baseConfig.webServer)
  ? baseConfig.webServer.map(normalizeServer)
  : baseConfig.webServer ? normalizeServer(baseConfig.webServer) : undefined;
export default {
  ...baseConfig,
  testDir: resolvedRootDir,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  outputDir: ${JSON.stringify(outputDir)},
  reporter: [["list"], [${JSON.stringify(reporterPath)}]],
  ...(webServer ? { webServer } : {}),
  use: {
    ...(baseConfig.use ?? {}),
    trace: ${JSON.stringify(traceConfig)},
  },
};
`;
  writeFileSync(wrapperConfig, wrapperSource);

  let exitStatus = 1;
  let report = null;
  let evaluation = null;
  try {
    // Re-verify exact selection directly on the generated wrapper config before executing tests.
    const wrapperInventory = listInventory({ configPath: wrapperConfig, filters: filterArgs });
    verifyExactExecutionPlan(selection.selectedTests, wrapperInventory);

    const env = {
      ...process.env,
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
    ], { stdio: "inherit", env });
    if (result.error) throw result.error;
    exitStatus = result.status ?? 1;
    try {
      report = JSON.parse(readFileSync(reportPath, "utf8"));
      evaluation = evaluateDiagnosticReport(report);
    } catch {
      evaluation = { verdict: "diagnostic-incomplete", acceptanceEligible: false, completeExecution: false, reasons: ["Unreadable diagnostic report"] };
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
    writeFileSync(provenancePath, JSON.stringify(identity, null, 2) + "\n");
  }

  let packed = null;
  if (opts.packDir) {
    packed = await packDiagnosticEvidence(outputDir, opts.packDir, identity, {
      policy: opts.packPolicy,
      traceTier: opts.traceTier,
      triageTotalLimit: opts.triageTotalLimit,
      maxTotalPayloadBytes: opts.maxTotalPayloadBytes,
    });
    if (process.env.GITHUB_OUTPUT) {
      const outLines = packed.parts.map((p, idx) => `part_${String(idx + 1).padStart(2, "0")}=${p.name}`);
      outLines.push(`index=diag-${identity.scope}-${identity.runId}-${identity.runAttempt}-index`);
      appendFileSync(process.env.GITHUB_OUTPUT, outLines.join("\n") + "\n");
    }
  }

  const executionOk = exitStatus === 0 && evaluation?.verdict === "diagnostic-passed";
  const packOk = !packed || (packed.packComplete && packed.errors.length === 0);
  const ok = executionOk && packOk;
  return {
    ok,
    executionOk,
    packOk,
    exitStatus: ok ? 0 : (exitStatus || 1),
    diagnosticOnly: true,
    acceptanceEligible: false,
    identity,
    outputDir,
    reportPath,
    evaluation,
    packed: packed ? {
      packDir: resolve(opts.packDir),
      policy: packed.policy,
      executionVerdict: packed.executionVerdict,
      packComplete: packed.packComplete,
      truncated: packed.truncated,
      totals: packed.totals,
      tierSummary: packed.tierSummary,
      parts: packed.parts.map(part => ({ name: part.name, tier: part.tier, size: part.size })),
      eocdWarnings: packed.eocdWarnings,
      errors: packed.errors,
    } : null,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const opts = parseRunnerArgs(process.argv.slice(2));
  const summary = await runDiagnostic(opts);
  console.log(JSON.stringify(summary, null, 2));
  if (summary.exitStatus && summary.exitStatus !== 0) process.exit(summary.exitStatus);
}
