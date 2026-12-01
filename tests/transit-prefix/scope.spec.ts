import { expect, test, type Page, type TestInfo } from "@playwright/test";
import {
  beginTransitPrefixAudit, beginPrefixStage, validatePrefixAudit, verifyPrefixStages,
  type TransitPrefixAuditScope,
} from "../e2e/transit-prefix-audit-scope";

const desktop = { width: 1440, height: 900 };
const narrow = { width: 390, height: 844 };
const fakePage = (viewport: typeof desktop) => ({ viewportSize: () => viewport } as Page);
const info = (file: string, title: string, project = "chromium") => ({
  file: "/tests/e2e/" + file, title, project: { name: project },
}) as TestInfo;

test("matches the seven natural cases and exactly six Home witnesses", () => {
  const witnesses = new Set<string>();
  for (const controls of ["classic", "guided", "actions"] as const) {
    for (const size of ["desktop", "narrow"] as const) {
      const file = size === "narrow" ? "transit-narrow.spec.ts"
        : controls === "actions" ? "transit-fieldwork-actions.spec.ts" : "transit-fieldwork.spec.ts";
      const origin = info(file, `${controls} records a complete Brownline ride (${size})`);
      const page = fakePage(size === "narrow" ? narrow : desktop);
      const scope = beginTransitPrefixAudit(page, controls, origin, true);
      expect(scope.witness.title).toBe(`${controls} records the complete home fieldwork (${size})`);
      witnesses.add(JSON.stringify(scope.witness));
    }
  }
  const negative = beginTransitPrefixAudit(fakePage(desktop), "actions",
    info("transit-fieldwork-actions.spec.ts", "unrecorded Brownline ride preserves the previous eight tasks"), false);
  expect(witnesses.has(JSON.stringify(negative.witness))).toBe(true);
  expect(witnesses.size).toBe(6);
});

test("rejects invalid routing, scope reuse and incomplete or out-of-order stages", () => {
  const title = "guided records a complete Brownline ride (desktop)";
  const file = "transit-fieldwork.spec.ts";
  const origin = info(file, title);
  const page = fakePage(desktop);
  expect(validatePrefixAudit(undefined, page, "guided", origin, false)).toBeUndefined();
  expect(() => beginTransitPrefixAudit(page, "guided", info("other.spec.ts", title), true)).toThrow();
  expect(() => beginTransitPrefixAudit(page, "guided", info(file, title + " extra"), true)).toThrow();
  expect(() => beginTransitPrefixAudit(page, "guided", info(file, title, "firefox"), true)).toThrow();
  expect(() => beginTransitPrefixAudit(page, "actions", origin, true)).toThrow();
  expect(() => beginTransitPrefixAudit(page, "guided", origin, false)).toThrow();
  expect(() => beginTransitPrefixAudit(fakePage(narrow), "guided", origin, true)).toThrow();
  const scope = beginTransitPrefixAudit(page, "guided", origin, true);
  expect(() => beginTransitPrefixAudit(page, "guided", origin, true)).toThrow();
  expect(() => validatePrefixAudit(scope, page, "guided", origin, false)).toThrow();
  expect(() => validatePrefixAudit(scope, page, "guided", origin, true, "historical")).toThrow();
  expect(() => validatePrefixAudit(scope, fakePage(desktop), "guided", origin, true)).toThrow();
  expect(() => validatePrefixAudit(scope, page, "guided", { ...origin }, true)).toThrow();
  expect(() => validatePrefixAudit({ ...scope } as TransitPrefixAuditScope, page, "guided", origin, true)).toThrow();
  expect(() => validatePrefixAudit({ ...scope, mode: "old" } as unknown as TransitPrefixAuditScope, page, "guided", origin, true)).toThrow();
  expect(() => beginPrefixStage(scope, "unknown" as never)).toThrow();
  expect(() => beginPrefixStage(scope, "home-return")).toThrow();
  beginPrefixStage(scope, "church-conversation");
  expect(() => beginPrefixStage(scope, "church-conversation")).toThrow();
  expect(() => verifyPrefixStages(scope)).toThrow("incomplete");
});
