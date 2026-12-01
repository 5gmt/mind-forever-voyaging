import { stat } from "node:fs/promises";
import { basename, extname, relative } from "node:path";
import type { Page, TestInfo } from "@playwright/test";
import { attachEvidence } from "./evidence-attachments";

type Controls = "classic" | "guided" | "actions";
const variant = "cinema-on-site";
const mode = "transit-prefix-v1";
export const prefixStages = {
  "church-conversation": { delegation: "D1", commands: 74, recording: true, progress: 6 },
  "church-return": { delegation: "D1", commands: 81, recording: false, progress: 6 },
  "cinema-movie": { delegation: "D2", commands: 89, recording: true, progress: 7 },
  "cinema-return": { delegation: "D2", commands: 96, recording: false, progress: 7 },
  "home-living-room": { delegation: "D3", commands: 105, recording: true, progress: 7 },
  "home-return": { delegation: "D3", commands: 111, recording: false, progress: 8 },
} as const;
export type PrefixStage = keyof typeof prefixStages;
const stages = Object.keys(prefixStages) as PrefixStage[];
type Phase = "throughPower" | "church" | "cinema" | "home" | "transit";
type Identity = {
  spec: string; title: string; project: string; controls: Controls;
  viewport: Readonly<{ width: number; height: number }>; variant: typeof variant;
};
const brand = Symbol("TransitPrefixAuditScope");
export type TransitPrefixAuditScope = Readonly<{
  [brand]: true; mode: typeof mode; origin: Readonly<Identity & { recordTransit: boolean }>;
  witness: Readonly<Identity & { group: string; recordHome: true }>; stages: readonly PrefixStage[];
}>;
type StageObservation = {
  requestCount: number;
  inputIds: { before: string | null | undefined; after: string | null | undefined };
  rawSha256: { before: string; after: string };
  normalizedRequestSha256: { expected: string; observed: string };
  locale: string | undefined;
  handoff: unknown;
};
type StageRun = {
  started: number; attachmentStart: number; finished?: number; attachmentEnd?: number;
  observation?: StageObservation;
};
type Audit = {
  page: Page; testInfo: TestInfo; started: number; attachmentStart: number; runs: Map<PrefixStage, StageRun>;
  phases: Partial<Record<Phase, { started: number; finished?: number }>>;
};
const registered = new WeakMap<TransitPrefixAuditScope, Audit>();
const sessions = new WeakSet<Page>();

function auditOf(scope: TransitPrefixAuditScope) {
  const audit = registered.get(scope);
  if (!audit || scope.mode !== mode || scope[brand] !== true) throw new Error("Unregistered Transit prefix scope");
  return audit;
}

export function beginTransitPrefixAudit(page: Page, controls: Controls, testInfo: TestInfo, recordTransit: boolean): TransitPrefixAuditScope {
  const spec = basename(testInfo.file);
  const narrow = spec === "transit-narrow.spec.ts";
  const size = narrow ? "narrow" : "desktop";
  const viewport = Object.freeze(narrow ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  const expectedSpec = narrow ? "transit-narrow.spec.ts"
    : controls === "actions" ? "transit-fieldwork-actions.spec.ts" : "transit-fieldwork.spec.ts";
  const expectedTitle = recordTransit ? `${controls} records a complete Brownline ride (${size})`
    : "unrecorded Brownline ride preserves the previous eight tasks";
  const actual = page.viewportSize();
  if (!["classic", "guided", "actions"].includes(controls) || spec !== expectedSpec ||
      testInfo.title !== expectedTitle || testInfo.project.name !== "chromium" ||
      actual?.width !== viewport.width || actual.height !== viewport.height ||
      typeof recordTransit !== "boolean" || (!recordTransit && (narrow || controls !== "actions")) || sessions.has(page)) {
    throw new Error(`Invalid Transit prefix case: ${spec} / ${testInfo.title} / ${controls} / ${JSON.stringify(actual)}`);
  }
  const identity: Omit<Identity, "spec" | "title"> = { project: testInfo.project.name, controls, viewport, variant };
  const scope: TransitPrefixAuditScope = Object.freeze({
    [brand]: true as const, mode, origin: Object.freeze({ ...identity, spec, title: testInfo.title, recordTransit }),
    witness: Object.freeze({ ...identity, spec: narrow ? "home-narrow.spec.ts" : "home-fieldwork.spec.ts",
      title: `${controls} records the complete home fieldwork (${size})`, group: `home-${size}`, recordHome: true as const }),
    stages: Object.freeze([...stages]),
  });
  const started = performance.now();
  registered.set(scope, { page, testInfo, started, attachmentStart: testInfo.attachments?.length ?? 0,
    runs: new Map(), phases: { throughPower: { started } } });
  sessions.add(page);
  return scope;
}

export function validatePrefixAudit(scope: TransitPrefixAuditScope | undefined, page: Page, controls: Controls, testInfo: TestInfo, recording: boolean, routeVariant: string = variant) {
  if (scope === undefined) return;
  const { page: origin, testInfo: originalInfo } = auditOf(scope);
  const actual = page.viewportSize();
  if (origin !== page || originalInfo !== testInfo || scope.origin.controls !== controls ||
      basename(testInfo.file) !== scope.origin.spec || testInfo.title !== scope.origin.title || testInfo.project.name !== scope.origin.project ||
      actual?.width !== scope.origin.viewport.width || actual.height !== scope.origin.viewport.height ||
      recording !== true || routeVariant !== variant) {
    throw new Error("Transit prefix scope does not match the recorded prefix/session");
  }
}

export function beginPrefixStage(scope: TransitPrefixAuditScope, stage: PrefixStage) {
  const { runs, testInfo } = auditOf(scope);
  if (stage !== scope.stages[runs.size] || !stage || [...runs.values()].some(run => run.finished === undefined)) {
    throw new Error(`Unknown, duplicate or out-of-order Transit prefix stage: ${stage}`);
  }
  const run: StageRun = { started: performance.now(), attachmentStart: testInfo.attachments?.length ?? 0 };
  runs.set(stage, run);
  return async (observation: StageObservation) => {
    if (run.finished !== undefined) throw new Error(`Duplicate completion: ${stage}`);
    const attachments = testInfo.attachments.slice(run.attachmentStart);
    const files = attachments.map(a => a.path ? a.name + extname(a.path) : a.name);
    const expected = scopedEvidence(stage, scope.origin.controls !== "classic");
    for (const file of expected) {
      if (files.filter(actual => actual === file).length !== 1 || !(await stat(testInfo.outputPath(file))).size) {
        throw new Error(`Missing or duplicate evidence: ${file}`);
      }
    }
    run.observation = observation;
    run.attachmentEnd = testInfo.attachments.length;
    run.finished = performance.now();
  };
}

export function verifyPrefixStages(scope: TransitPrefixAuditScope) {
  const { runs } = auditOf(scope);
  if (scope.stages.some(stage => runs.get(stage)?.finished === undefined)) {
    throw new Error("Transit prefix audit incomplete");
  }
}

export function switchPrefixPhase(scope: TransitPrefixAuditScope | undefined, previous: Phase, next?: Phase) {
  if (scope === undefined) return;
  const { phases } = auditOf(scope);
  const phase = phases[previous];
  if (!phase || phase.finished !== undefined || (next && phases[next])) throw new Error(`Invalid Transit phase transition: ${previous} → ${next}`);
  phase.finished = performance.now();
  if (next) phases[next] = { started: phase.finished };
}

function scopedEvidence(stage: PrefixStage, assisted: boolean) {
  const label = `transit-prefix-${stage}`;
  const files = [`${label}.json`, `${label}.png`, `${label}-accessibility.txt`];
  if (stage.startsWith("cinema-")) {
    const map = stage.replace("cinema-", "cinema-prefix-");
    for (const panel of ["main", "companion"]) files.push(`${map}-日本語-${panel}-accessibility.txt`);
    if (assisted) {
      for (const panel of ["route", "brief"]) files.push(`${map}-${panel}.png`, `${map}-${panel}-accessibility.txt`);
      files.push(`${map}-drawer-bottom.json`);
    }
  }
  if (assisted && stage.startsWith("church-")) {
    const audit = stage === "church-conversation" ? 6 : 8;
    for (const panel of ["main", "companion"]) files.push(`church-${panel}-actor-${audit}-departed-日本語-accessibility.txt`);
  }
  if (assisted && stage === "home-return") files.push("home-return-brief.png", "home-return-brief-accessibility.txt");
  return files;
}

function witnessEvidence(stage: PrefixStage, assisted: boolean) {
  const [milestone, site] = stage.split("-");
  const files: string[] = [];
  const name = milestone === "home" ? `${stage}-reading` : `${stage}-recovery`;
  for (const i of [1, 2, 3, 4]) {
    files.push(`${name}-${i}.png`, `${name}-${i}-accessibility.txt`);
    const locale = i % 2 === 0 ? "日本語" : "English";
    if (milestone === "church" && assisted) {
      const audit = (site === "conversation" ? 5 : 10) + i;
      for (const panel of ["main", "companion"]) files.push(`church-${panel}-actor-${audit}-departed-${locale}-accessibility.txt`);
    }
    if (milestone === "cinema") {
      for (const panel of ["main", "companion"]) files.push(`${name}-${i}-${locale}-${panel}-accessibility.txt`);
      if (assisted && i % 2 === 0) {
        for (const panel of ["route", "brief"]) files.push(`${name}-${i}-${panel}.png`, `${name}-${i}-${panel}-accessibility.txt`);
        files.push(`${name}-${i}-drawer-bottom.json`);
      }
    }
  }
  files.push(`${stage}-reading.json`);
  return files;
}

function requiredRetainedEvidence(scope: TransitPrefixAuditScope) {
  const { controls, viewport } = scope.origin;
  const files = [
    `newspaper-${controls}-turns.json`, `newspaper-${controls}-ja-accessibility.txt`,
    "restaurant-turns.json", "restaurant-meal-status.json", "restaurant-meal.png", "restaurant-scroll.json", "restaurant-return.png",
    "city-hall-runtime-observations.json", "city-hall-reading.json", "city-hall-return.png",
    "city-hall-talk-ui.txt", "city-hall-conversation-ja.png", "city-hall-after-look.png",
    "power-station-runtime-observations.json", "power-station-reading.json", "power-station-return-reading.json",
    "power-station-wicker-reading.json", "power-station-wicker-reading.png", "power-station-reading-ja.png", "power-station-return.png",
    "church-talk-controls-accessibility.txt", "church-talk-controls.png",
    "church-runtime-observations.json", "church-return.png",
    "cinema-runtime-observations.json", "cinema-return.png", "home-runtime-observations.json",
    "transit-runtime-observations.json",
  ];
  for (const label of ["editorial", "return-editorial"]) {
    const newspaper = `newspaper-${controls}`;
    files.push(`${newspaper}-ja-${label}.png`, `${newspaper}-ja-${label}-scroll.json`,
      `${newspaper}-en-${label}.png`, `${newspaper}-en-${label}-accessibility.txt`);
  }
  for (const i of [1, 2, 3, 4]) {
    files.push(`city-hall-recovery-${i}-accessibility.txt`);
    for (const label of ["recovery", "return-recovery"]) {
      const prefix = `power-station-${label}-${i}`;
      files.push(`${prefix}.png`, `${prefix}-accessibility.txt`);
    }
  }
  for (const panel of ["main", "companion"]) {
    for (const locale of ["English", "日本語"]) files.push(`cinema-arrival-${locale}-${panel}-accessibility.txt`);
    if (controls === "classic") continue;
    for (const i of [1, 2, 3, 4]) {
      files.push(`church-${panel}-actor-${i}-present-${i % 2 ? "English" : "日本語"}-accessibility.txt`);
    }
    for (const i of [5, 7]) files.push(`church-${panel}-actor-${i}-departed-日本語-accessibility.txt`);
    for (const stage of ["building", "apartment"]) {
      for (const lang of ["en", "ja"]) files.push(`home-${stage}-${lang}-${panel}-accessibility.txt`);
    }
  }
  if (controls !== "classic") {
    files.push(`navigation-${controls}-arrival.png`, "restaurant-drawer.png", "restaurant-meal-ui-accessibility.txt",
      "city-hall-map-entry.png", "city-hall-map-entry-accessibility.txt", "city-hall-talk-controls.png",
      "city-hall-assignment-inference.txt");
    for (const stage of ["entrance", "facility-off", "inference", "return-map"]) {
      for (const suffix of ["", "-route"]) {
        const label = `power-station-${stage}${suffix}`;
        files.push(`${label}.png`, `${label}.txt`);
      }
    }
    for (const stage of ["before-route", "arrival-off", "conversation-inference", "return-map"]) {
      const label = `church-${stage}`;
      for (const panel of ["route", "checklist"]) files.push(`${label}-${panel}.png`, `${label}-${panel}-accessibility.txt`);
      if (viewport.width < 500) files.push(`${label}-drawer-bottom.json`);
    }
    for (const stage of ["before-purchase", "purchase-only"]) {
      const label = `cinema-${stage}`;
      for (const panel of ["route", "brief"]) files.push(`${label}-${panel}.png`, `${label}-${panel}-accessibility.txt`);
      files.push(`${label}-drawer-bottom.json`);
    }
    files.push("home-entrance-map-accessibility.txt", "home-entrance-map.png");
  }
  return files;
}

export async function attachPrefixInventory(scope: TransitPrefixAuditScope, completed: boolean) {
  const { testInfo, started, attachmentStart, runs, phases } = auditOf(scope);
  const end = performance.now();
  const describe = (entries: TestInfo["attachments"]) => entries.filter(a => a.path).map(a => ({
    name: a.name, reportPath: a.path!, path: testInfo.outputPath(a.name + extname(a.path!)),
    caseRelativePath: a.name + extname(a.path!), reportCaseRelativePath: relative(testInfo.outputDir, a.path!), contentType: a.contentType,
  }));
  const attachments = describe(testInfo.attachments.slice(attachmentStart));
  const pathCounts = new Map<string, number>();
  for (const { path } of attachments) pathCounts.set(path, (pathCounts.get(path) ?? 0) + 1);
  // The retained Newspaper audit attaches this same path twice, before and after the locale audit.
  const newspaperOwner = testInfo.outputPath(`newspaper-${scope.origin.controls}-ja-accessibility.txt`);
  const legacyDuplicateReference = pathCounts.get(newspaperOwner) === 2 ? newspaperOwner : null;
  const duplicatePaths = [...pathCounts].filter(([path, count]) => count > 1 && path !== legacyDuplicateReference)
    .map(([path]) => path);
  const assisted = scope.origin.controls !== "classic";
  const inStage = ({ name }: { name: string }) => name.startsWith("transit-prefix-")
    || /^cinema-prefix-/.test(name)
    || /^church-(?:main|companion)-actor-(?:6|8)-departed-日本語-/.test(name);
  const retained = attachments.filter(a => !inStage(a)).map(a => {
    const row = /^(newspaper|restaurant|navigation)-/.test(a.name) ? "R0"
      : /^(city-hall|power-station)-/.test(a.name) ? "R1"
      : a.name.startsWith("church-") ? "R2" : a.name.startsWith("cinema-") ? "R3"
      : a.name.startsWith("home-") ? "R4" : "R5";
    const checkpoint = /^church-(?:main|companion)-actor-([1-57])-/.exec(a.name)?.[1];
    return { ...a, row, checkpoint: checkpoint ? ({ "5": "after-talk", "7": "after-LOOK" }[checkpoint] ?? "arrival") : a.name };
  });
  const requiredRetained = requiredRetainedEvidence(scope);
  const missingRetained = requiredRetained.filter(file => !retained.some(a => a.caseRelativePath === file));
  const referenceCountDiscrepancies = [];
  if (pathCounts.get(newspaperOwner) !== 2) referenceCountDiscrepancies.push("Newspaper Japanese owner: expected 2 references");
  for (const locale of ["English", "日本語"]) {
    const localeName = new RegExp(`^restaurant-${locale}-[0-9]+-accessibility$`);
    const observed = retained.filter(a => localeName.test(a.name)).length;
    if (observed !== 2) referenceCountDiscrepancies.push(`Restaurant ${locale} owner: expected 2 references, observed ${observed}`);
  }
  const stageEvidence = scope.stages.map(stage => {
    const run = runs.get(stage);
    const observed = run ? describe(testInfo.attachments.slice(run.attachmentStart, run.attachmentEnd).filter(a => inStage(a) || stage === "home-return" && a.name.startsWith("home-return-brief"))) : [];
    return { stage, ...prefixStages[stage], status: run ? run.finished === undefined ? "incomplete" : "completed" : "not reached",
      auditMs: run ? Math.round((run.finished ?? end) - run.started) : null, observed,
      boundary: run?.observation, expectedCaseFiles: scopedEvidence(stage, assisted),
      witnessExpectedCaseFiles: witnessEvidence(stage, assisted) };
  });
  const timing = Object.fromEntries(Object.entries(phases).map(([phase, span]) => {
    const total = Math.round((span.finished ?? end) - span.started);
    const audits = stageEvidence.filter(s => s.stage.startsWith(phase + "-")).reduce((sum, s) => sum + (s.auditMs ?? 0), 0);
    return [phase, { totalMs: total, coreMs: total - audits, auditMs: audits, completed: span.finished !== undefined }];
  }));
  await attachEvidence(testInfo, "transit-prefix-audit", JSON.stringify({
    mode: scope.mode, origin: scope.origin, witness: scope.witness,
    completed: completed && !duplicatePaths.length && !missingRetained.length && !referenceCountDiscrepancies.length,
    stages: stageEvidence, duplicatePaths, legacyDuplicateReference, requiredRetained, missingRetained, referenceCountDiscrepancies,
    retained, absentAssistedUI: !assisted,
    timing: { phases: timing, elapsedMs: Math.round(end - started),
      setupAndTeardown: "Outside measured route phases; use the runner timing report." },
  }, null, 2));
  if (completed && (duplicatePaths.length || missingRetained.length || referenceCountDiscrepancies.length)) {
    throw new Error(`Transit evidence inventory mismatch. Duplicate: ${duplicatePaths.join(", ")}. Missing: ${missingRetained.join(", ")}. References: ${referenceCountDiscrepancies.join(", ")}`);
  }
}
