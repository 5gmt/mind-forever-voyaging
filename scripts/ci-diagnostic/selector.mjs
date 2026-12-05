import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { groupForFile, groups } from "../ci-e2e.mjs";
import { assertSafeToken } from "./identity.mjs";

const playwrightCli = fileURLToPath(new URL("../../node_modules/@playwright/test/cli.js", import.meta.url));
export const maxSingleFilterArgBytes = 65536;

const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Canonical Playwright ID contract shared by --list JSON inventory and DiagnosticReporter:
// - Playwright `--list --reporter=json` emits `spec.id` and per-project `test.projectName`.
// - Playwright runtime Reporter receives `test.id` (which equals `spec.id`) and `test.parent.project()?.name ?? ""`.
// Both map identically to `${specId}:${projectName}`.
export function formatCaseId(specId, projectName = "") {
  assertSafeToken(specId, "specId");
  const project = projectName ?? "";
  if (typeof project !== "string") throw new Error("Invalid projectName");
  return `${specId}:${project}`;
}

export function formatExactKey(file, title, projectName = "") {
  assertSafeToken(file, "file");
  assertSafeToken(title, "title");
  const project = projectName ?? "";
  if (typeof project !== "string") throw new Error("Invalid projectName");
  return `${file}::${title}::${project}`;
}

export function listInventory({ cwd = process.cwd(), configPath, filters = [] } = {}) {
  const args = [playwrightCli, "test", "--list", "--reporter=json"];
  if (configPath !== undefined) {
    assertSafeToken(configPath, "configPath");
    args.push("--config", resolve(cwd, configPath));
  }
  for (const filter of filters) {
    const value = String(filter);
    assertSafeToken(value, "playwright filter");
    args.push(value);
  }

  const raw = execFileSync(process.execPath, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  const report = JSON.parse(raw);
  if (report.errors?.length) {
    throw new Error(`Playwright list failed: ${JSON.stringify(report.errors)}`);
  }

  const rootDir = report.config?.rootDir;
  if (!rootDir || typeof rootDir !== "string") {
    throw new Error("Playwright inventory missing config.rootDir");
  }

  const tests = [];
  const seenIds = new Set();
  const visit = (suite, suiteChain = []) => {
    const nextChain = suite.title ? [...suiteChain, suite.title] : suiteChain;
    for (const spec of suite.specs ?? []) {
      const file = String(spec.file ?? "").split("\\").join("/");
      const describeTitles = nextChain.slice(1); // Drop file suite title; spec.file captures it.
      const titleParts = [...describeTitles, spec.title];
      const title = titleParts.join(" > ");
      const tags = (spec.tags ?? []).map(tag => (tag.startsWith("@") ? tag : `@${tag}`));
      for (const test of spec.tests ?? []) {
        const project = test.projectName ?? "";
        const id = formatCaseId(spec.id, project);
        if (seenIds.has(id)) {
          throw new Error(`Duplicate Playwright case ID in inventory: ${id}`);
        }
        seenIds.add(id);
        const exactKey = formatExactKey(file, title, project);
        const grepSegments = [...(project ? [project] : []), ...nextChain, spec.title];
        const tagLookaheads = tags.map(tag => `(?=.* ${escapeRegex(tag)}(?: |$))`).join("");
        const tagGap = tags.length ? `(?: (?:${tags.map(escapeRegex).join("|")}))*` : "";
        const grepPattern = `${tagLookaheads}${grepSegments.map(escapeRegex).join(`${tagGap} `)}${tagGap}`;
        tests.push({
          id,
          specId: spec.id,
          file,
          line: spec.line,
          column: spec.column,
          title,
          titleParts,
          tags,
          project,
          group: groupForFile(file),
          exactKey,
          grepTarget: [...grepSegments, ...tags].join(" "),
          grepPattern,
        });
      }
    }
    for (const child of suite.suites ?? []) visit(child, nextChain);
  };
  for (const suite of report.suites ?? []) visit(suite, []);

  if (!tests.length) {
    throw new Error("No browser tests found in inventory");
  }
  return { rootDir, tests };
}

export function resolveSelection(inventory, { groups: selectedGroups = [], cases: selectedCases = [] } = {}) {
  if (!Array.isArray(selectedGroups) || !Array.isArray(selectedCases)) {
    throw new Error("Selector groups and cases must be arrays");
  }
  if (!selectedGroups.length && !selectedCases.length) {
    throw new Error("Empty selector: specify at least one --group or --case");
  }

  const tests = inventory?.tests ?? [];
  if (!Array.isArray(tests) || !tests.length) {
    throw new Error("Empty inventory cannot satisfy selection");
  }
  const seenGroups = new Set();
  const seenCaseSelectors = new Set();
  const selectedMap = new Map();

  for (const group of selectedGroups) {
    assertSafeToken(group, "group selector");
    if (!groups.includes(group)) {
      throw new Error(`Unknown E2E group: ${group}`);
    }
    if (seenGroups.has(group)) {
      throw new Error(`Duplicate group selector: ${group}`);
    }
    seenGroups.add(group);
    const matching = tests.filter(test => test.group === group);
    if (!matching.length) {
      throw new Error(`Empty E2E group in inventory: ${group}`);
    }
    for (const test of matching) {
      if (selectedMap.has(test.id)) {
        throw new Error(`Duplicate test selected across groups: ${test.id}`);
      }
      selectedMap.set(test.id, test);
    }
  }

  for (const selector of selectedCases) {
    assertSafeToken(selector, "case selector");
    if (seenCaseSelectors.has(selector)) {
      throw new Error(`Duplicate case selector: ${selector}`);
    }
    seenCaseSelectors.add(selector);

    const byId = tests.filter(test => test.id === selector);
    const byExactKey = tests.filter(test => test.exactKey === selector);
    if (byId.length > 1) {
      throw new Error(`Ambiguous case ID matched ${byId.length} tests: ${selector}`);
    }
    if (byExactKey.length > 1) {
      throw new Error(`Ambiguous exact case key matched ${byExactKey.length} tests: ${selector}`);
    }
    if (byId.length === 1 && byExactKey.length === 1 && byId[0].id !== byExactKey[0].id) {
      throw new Error(`Ambiguous case selector matched different ID and exactKey targets: ${selector}`);
    }
    const matches = byId.length ? byId : byExactKey;
    if (!matches.length) {
      throw new Error(`Unknown case selector (expected exact case ID or file::title::project): ${selector}`);
    }
    const test = matches[0];
    if (selectedMap.has(test.id)) {
      throw new Error(`Duplicate or overlapping case selector: ${selector} (${test.id})`);
    }
    selectedMap.set(test.id, test);
  }

  const selectedTests = tests.filter(test => selectedMap.has(test.id));
  const mode = selectedGroups.length && selectedCases.length
    ? "mixed"
    : selectedGroups.length
      ? "group"
      : "case";
  return {
    mode,
    selectedGroups: [...seenGroups],
    selectedCases: [...seenCaseSelectors],
    selectedTests,
    selectedIds: selectedTests.map(test => test.id).sort(),
  };
}

export function buildPlaywrightFilterArgs(selectedTests, rootDir, inventoryTests = null) {
  if (!Array.isArray(selectedTests) || !selectedTests.length) {
    throw new Error("Cannot build Playwright filters for an empty test selection");
  }
  assertSafeToken(rootDir, "rootDir");

  const selectedFileSet = new Set(selectedTests.map(test => test.file));
  const fileFilters = [...selectedFileSet]
    .map(file => `^${escapeRegex(resolve(rootDir, file))}$`);
  const selectedProjects = [...new Set(selectedTests.map(test => test.project).filter(Boolean))];
  const selectedProjectSet = new Set(selectedProjects);
  const selectedIdSet = new Set(selectedTests.map(test => test.id));

  const args = [
    ...fileFilters,
    ...selectedProjects.flatMap(project => ["--project", project]),
  ];

  // When every test in the file x project cross-product is selected, omit --grep
  // so large group/full selections do not produce oversized CLI regex arguments.
  const canElideGrep = Array.isArray(inventoryTests) &&
    inventoryTests.length > 0 &&
    inventoryTests
      .filter(test => selectedFileSet.has(test.file) && (!selectedProjectSet.size || selectedProjectSet.has(test.project)))
      .every(test => selectedIdSet.has(test.id));

  if (!canElideGrep) {
    const grepParts = selectedTests.map(test => test.grepPattern ?? escapeRegex(test.grepTarget));
    const grepPattern = `^(?:${grepParts.join("|")})$`;
    args.push("--grep", grepPattern);
  }

  for (const arg of args) {
    if (Buffer.byteLength(arg, "utf8") > maxSingleFilterArgBytes) {
      throw new Error(`Generated Playwright filter argument exceeds ${maxSingleFilterArgBytes} bytes`);
    }
  }
  return args;
}

export function verifyExactExecutionPlan(selectedTests, listedInventory) {
  if (!Array.isArray(selectedTests) || !selectedTests.length) {
    throw new Error("Expected non-empty selectedTests for execution plan verification");
  }
  const expectedIds = selectedTests.map(test => test.id).sort();
  const actualIds = (listedInventory?.tests ?? []).map(test => test.id).sort();
  if (new Set(expectedIds).size !== expectedIds.length || new Set(actualIds).size !== actualIds.length) {
    throw new Error("Execution plan contains duplicate test IDs");
  }
  if (JSON.stringify(expectedIds) !== JSON.stringify(actualIds)) {
    const missing = expectedIds.filter(id => !actualIds.includes(id));
    const leaked = actualIds.filter(id => !expectedIds.includes(id));
    throw new Error(`Execution plan mismatch: missing=[${missing.join(", ")}] leaked=[${leaked.join(", ")}]`);
  }
  return true;
}

export function summarizeInventoryByGroup(inventory) {
  const counts = Object.fromEntries(groups.map(group => [group, 0]));
  for (const test of inventory.tests) {
    counts[test.group] = (counts[test.group] ?? 0) + 1;
  }
  return { total: inventory.tests.length, groups: counts };
}

export function parseSelectorCliArgs(argv) {
  const result = { listInventory: false, groups: [], cases: [], configPath: undefined };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--list-inventory") {
      result.listInventory = true;
    } else if (arg === "--group") {
      if (i + 1 >= argv.length) throw new Error("Missing value for --group");
      result.groups.push(argv[++i]);
    } else if (arg === "--case") {
      if (i + 1 >= argv.length) throw new Error("Missing value for --case");
      result.cases.push(argv[++i]);
    } else if (arg === "--config") {
      if (i + 1 >= argv.length) throw new Error("Missing value for --config");
      result.configPath = argv[++i];
    } else {
      throw new Error(`Unknown selector option: ${arg}`);
    }
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const parsed = parseSelectorCliArgs(process.argv.slice(2));
  const inventory = listInventory({ configPath: parsed.configPath });
  if (parsed.listInventory && !parsed.groups.length && !parsed.cases.length) {
    console.log(JSON.stringify({ summary: summarizeInventoryByGroup(inventory), tests: inventory.tests }, null, 2));
  } else {
    const selection = resolveSelection(inventory, parsed);
    const filterArgs = buildPlaywrightFilterArgs(selection.selectedTests, inventory.rootDir, inventory.tests);
    const verifiedInventory = listInventory({ configPath: parsed.configPath, filters: filterArgs });
    verifyExactExecutionPlan(selection.selectedTests, verifiedInventory);
    console.log(JSON.stringify({
      diagnosticOnly: true,
      acceptanceEligible: false,
      mode: selection.mode,
      selectedGroups: selection.selectedGroups,
      selectedCases: selection.selectedCases,
      selectedIds: selection.selectedIds,
      filterArgs,
      verifiedCount: verifiedInventory.tests.length,
    }, null, 2));
  }
}
