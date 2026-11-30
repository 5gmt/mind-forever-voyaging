import { test } from "@playwright/test";
import { acceptTransitMilestone } from "./transit-acceptance";

test("actions records a complete Brownline ride (desktop)", async ({ page }, testInfo) => {
  // Owner-approved interim exception; scope and removal criteria: docs/plans/ci-bounded-evidence.md.
  test.setTimeout(660_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await acceptTransitMilestone(page, "actions", testInfo);
});

test("unrecorded Brownline ride preserves the previous eight tasks", async ({ page }, testInfo) => {
  test.setTimeout(540_000);
  await acceptTransitMilestone(page, "actions", testInfo, false);
});
