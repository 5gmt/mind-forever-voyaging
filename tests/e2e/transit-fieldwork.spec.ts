import { test } from "@playwright/test";
import { acceptFirstReviewTail } from "./first-review-acceptance";
import { acceptTransitMilestone, probeStationOnly, probeTransitBoundary } from "./transit-acceptance";

for (const controls of ["classic", "guided"] as const) {
  test(`${controls} records a complete Brownline ride (desktop)`, async ({ page }, testInfo) => {
    test.setTimeout(540_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    const context = await acceptTransitMilestone(page, controls, testInfo);
    await acceptFirstReviewTail(page, controls, testInfo, context);
  });
}

test("recording a train depart from the station does not credit an onboard ride", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await probeStationOnly(page, testInfo);
});

for (const scenario of ["identity-history", "controls-timing", "recording"] as const) {
  test(`guards transit ${scenario} with controlled bridge reports`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await probeTransitBoundary(page, testInfo, scenario);
  });
}
