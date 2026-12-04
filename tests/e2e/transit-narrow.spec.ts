import { test } from "@playwright/test";
import { acceptFirstReviewTail } from "./first-review-acceptance";
import { acceptTransitMilestone } from "./transit-acceptance";

for (const controls of ["classic", "guided", "actions"] as const) {
  test(`${controls} records a complete Brownline ride (narrow)`, async ({ page }, testInfo) => {
    test.setTimeout(540_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const context = await acceptTransitMilestone(page, controls, testInfo);
    await acceptFirstReviewTail(page, controls, testInfo, context);
  });
}
