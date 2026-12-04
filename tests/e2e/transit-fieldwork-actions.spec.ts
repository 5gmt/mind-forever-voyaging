import { test } from "@playwright/test";
import { acceptFirstReviewTail } from "./first-review-acceptance";
import { acceptTransitMilestone } from "./transit-acceptance";

test("actions records a complete Brownline ride (desktop)", async ({ page }, testInfo) => {
  test.setTimeout(540_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const context = await acceptTransitMilestone(page, "actions", testInfo);
  await acceptFirstReviewTail(page, "actions", testInfo, context);
});

test("unrecorded Brownline ride preserves the previous eight tasks", async ({ page }, testInfo) => {
  test.setTimeout(540_000);
  const context = await acceptTransitMilestone(page, "actions", testInfo, false);
  await acceptFirstReviewTail(page, "actions", testInfo, context, false);
});
