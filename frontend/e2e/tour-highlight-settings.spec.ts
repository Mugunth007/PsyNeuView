/**
 * The walkthrough ring follows Settings ▸ Tutorials and Voice ▸ Highlight (#100):
 * its thickness, colour and pulse, and the arrow is off unless asked for.
 *
 * The sample ring in Settings is captioned and pulses only briefly (#732):
 * still on opening, pulsing for about 3 s after a Ring setting changes
 * (Playwright's clock skips the wait), while hovered, and never under
 * Reduce motion.
 */
import { mutatingTest as test, expect } from "./test-base";
import type { Locator, Page } from "@playwright/test";

/** The sample's running CSS animation, or "none". */
const animationOf = (sample: Locator) => sample.evaluate((el) => getComputedStyle(el).animationName);

async function openHighlightSettings(page: Page) {
  await page.goto("/");
  await page.getByTestId("settings-button").click();
  await page.getByTestId("settings-section-tutorials-voice").click();
  const sample = page.getByTestId("tour-ring-sample");
  await expect(sample).toBeVisible();
  return sample;
}

test.describe("Walkthrough highlight settings", { tag: "@ci" }, () => {
  test("defaults: a medium blue ring that pulses gently, and no arrow", async ({ page }) => {
    await page.goto("/?tour=orientation-window");
    const ring = page.getByTestId("tour-highlight");
    await expect(ring).toBeVisible({ timeout: 30_000 });
    await expect(ring).toHaveCSS("border-top-width", "4px");
    await expect(ring).toHaveAttribute("data-pulse", "gentle");
    await expect(ring).toHaveClass(/pnv-tour-ring-pulse-gentle/);
    await expect(page.getByTestId("tour-pointer")).toHaveCount(0);
    // Without the arrow, a pointer step shows its words at once.
    await expect(page.getByTestId("tour-instruction")).not.toHaveText("…");
  });

  test("the chosen thickness, colour and pulse reach the ring", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("psyneuview.tour.ringThickness", "thick");
      localStorage.setItem("psyneuview.tour.ringColor", "orange");
      localStorage.setItem("psyneuview.tour.ringPulse", "off");
    });
    await page.goto("/?tour=orientation-window");
    const ring = page.getByTestId("tour-highlight");
    await expect(ring).toBeVisible({ timeout: 30_000 });
    await expect(ring).toHaveCSS("border-top-width", "6px");
    await expect(ring).toHaveAttribute("data-pulse", "off");
    await expect(ring).not.toHaveClass(/pnv-tour-ring-pulse/);
    const orange = await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.color = "var(--pnv-walkthrough-ring-orange)";
      document.body.appendChild(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    });
    await expect(ring).toHaveCSS("border-top-color", orange);
  });

  test("Settings changes the ring, and the sample shows it", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("settings-button").click();
    await page.getByTestId("settings-section-tutorials-voice").click();
    await page.getByTestId("setting-tour-ring-thickness").selectOption("thin");
    await expect(page.getByTestId("tour-ring-sample")).toHaveCSS("border-top-width", "2px");
    await page.getByTestId("setting-tour-arrow").check();
    expect(await page.evaluate(() => localStorage.getItem("psyneuview.tour.showArrow"))).toBe("on");
    expect(await page.evaluate(() => localStorage.getItem("psyneuview.tour.ringThickness"))).toBe("thin");
  });

  test("the Settings sample is captioned and still until a Ring choice is looked at (#732)", async ({ page }) => {
    await page.clock.install();
    const sample = await openHighlightSettings(page);
    const caption = page.getByTestId("tour-ring-sample-caption");
    await expect(caption).toHaveText("Sample: how the ring looks");
    await expect(page.getByTestId("setting-tour-ring-pulse")).toHaveAccessibleDescription("Sample: how the ring looks");
    await expect(sample).toHaveAttribute("aria-hidden", "true");
    // Still on opening, drawn at full strength.
    await expect(sample).toHaveAttribute("data-pulsing", "false");
    expect(await animationOf(sample)).toBe("none");
    const box = await sample.boundingBox();

    // Changing Pulse animates it; about 3 s later it is still again.
    await page.getByTestId("setting-tour-ring-pulse").selectOption("strong");
    await expect(sample).toHaveAttribute("data-pulsing", "true");
    expect(await animationOf(sample)).toBe("pnv-tour-ring-pulse");
    await page.getByTestId("tour-ring-sample-caption").click(); // focus leaves the Ring controls
    await page.clock.runFor(3_100);
    await expect(sample).toHaveAttribute("data-pulsing", "false");
    expect(await animationOf(sample)).toBe("none");

    // Hover animates it, and leaving stops it.
    await sample.hover();
    await expect(sample).toHaveAttribute("data-pulsing", "true");
    await page.mouse.move(0, 0);
    await expect(sample).toHaveAttribute("data-pulsing", "false");

    // Keyboard focus on a Ring control animates it.
    await page.getByTestId("setting-tour-ring-color").focus();
    await expect(sample).toHaveAttribute("data-pulsing", "true");

    // Nothing moved.
    expect(await sample.boundingBox()).toEqual(box);
  });

  test("under Reduce motion the Settings sample never pulses (#732)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const sample = await openHighlightSettings(page);
    await page.getByTestId("setting-tour-ring-pulse").selectOption("strong");
    await sample.hover();
    expect(await animationOf(sample)).toBe("none");
  });
});
