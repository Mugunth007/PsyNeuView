/**
 * Reduce motion: nothing animates when the system or Settings asks (#637).
 *
 * A user who keeps reduced motion on reported motion that distracted them.
 * PsyNeuView now follows the system's request by default, and Settings ▸
 * Appearance ▸ Motion ▸ Reduce motion can turn it on or off for the app.
 *
 *   - With the system asking (emulated): `<html>` carries the class, and
 *     through a save (the status line, which used to pulse; the busy wheel),
 *     a notice sliding in, and a hover over a node (its connector fades in),
 *     no CSS animation or transition runs anywhere on the page. Settings says
 *     it is following the system, which asks for less motion.
 *   - With the system not asking: motion is on, and the setting's On turns
 *     it off, Off turns it back on even with the system asking, and the
 *     choice is remembered across a reload.
 */
import { mutatingTest as test, expect, showSaveButton } from "./test-base";
import type { Page } from "@playwright/test";
import path from "path";
import { copyFileSync, mkdtempSync } from "fs";
import { tmpdir } from "os";
import { fixturePath } from "./fixtures";

function scratchModel(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "pnv-637-"));
  const to = path.join(dir, "two_mech_motion.py");
  copyFileSync(fixturePath("two_mech_projection"), to);
  return to;
}

async function openFromPath(page: Page, model: string) {
  await page.getByTestId("open-menu").click();
  await page.getByTestId("open-menu-open-from-path").click();
  const prompt = page.locator('input[placeholder*="/path/to/model.py"]');
  await prompt.fill(model);
  await prompt.press("Enter");
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });
}

/** Every animation or transition on the page that is running or about to. */
const moving = (page: Page) =>
  page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => a.playState === "running" || a.playState === "paused" || a.pending)
      .map((a) => {
        const t = (a.effect as KeyframeEffect | null)?.target as Element | null;
        const name = (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? a.constructor.name;
        return `${name} on ${t?.tagName.toLowerCase() ?? "?"}.${(t?.className ?? "").toString().slice(0, 60)}`;
      }),
  );

const reduced = (page: Page) => page.evaluate(() => document.documentElement.classList.contains("pnv-reduce-motion"));

async function openMotionSetting(page: Page) {
  await page.getByTestId("settings-button").click();
  await page.getByTestId("settings-section-appearance").click();
  const select = page.getByTestId("setting-reduce-motion");
  await select.scrollIntoViewIfNeeded();
  return select;
}

async function closeSettings(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("settings-panel")).toBeHidden();
}

// The toolbar's Save button is hidden by default (#772); this spec uses it.
test.beforeEach(async ({ page }) => showSaveButton(page));

test.describe("reduce motion (#637)", { tag: "@ci" }, () => {
  test("with the system asking, nothing on the page animates", async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => localStorage.setItem("psyneuview_layout_code_visible", "true"));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    expect(await reduced(page), "follows the system by default").toBe(true);
    await openFromPath(page, scratchModel());

    // An edit, then Save: the status line and the busy wheel come and go.
    await page.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText("\n# an edit to save\n");
    const save = page.getByRole("button", { name: "Save", exact: true });
    await expect(save).toBeEnabled({ timeout: 30_000 });
    const seen: string[] = [];
    let strip = false;
    let done = false;
    const sampler = (async () => {
      while (!done) {
        seen.push(...(await moving(page)));
        strip ||= await page.getByTestId("status-bar").isVisible().catch(() => false);
        await page.waitForTimeout(30);
      }
    })();
    await save.click();
    await expect(save).toBeDisabled({ timeout: 30_000 });

    // A notice: Redo with nothing to redo. It used to slide in.
    await page.locator(".react-flow__pane").click({ position: { x: 300, y: 5 } });
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(page.getByTestId("notification").filter({ hasText: "Nothing to redo" })).toBeVisible();

    // A hover over a node: its connector used to fade in.
    await page.locator(".react-flow__node").first().hover();
    await page.waitForTimeout(300);
    done = true;
    await sampler;
    expect(strip, "the status line showed while saving").toBe(true);
    expect([...new Set(seen)], "no animation or transition ran").toEqual([]);

    // Settings says what it is following.
    const select = await openMotionSetting(page);
    await expect(select).toHaveValue("system");
    await expect(page.getByTestId("reduce-motion-system-note")).toContainText("asks for less motion");
    await closeSettings(page);
  });

  test("the setting turns motion off or on whatever the system says, and is remembered", async ({ page }) => {
    test.setTimeout(60_000);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    expect(await reduced(page), "the system doesn't ask: motion is on").toBe(false);

    let select = await openMotionSetting(page);
    await expect(page.getByTestId("reduce-motion-system-note")).toContainText("doesn't ask for less motion");
    await select.selectOption("on");
    expect(await reduced(page)).toBe(true);
    await expect(page.getByTestId("reduce-motion-system-note")).toHaveCount(0);
    await closeSettings(page);

    await page.reload();
    expect(await reduced(page), "On is remembered").toBe(true);

    // Off wins over the system asking.
    await page.emulateMedia({ reducedMotion: "reduce" });
    select = await openMotionSetting(page);
    await select.selectOption("off");
    expect(await reduced(page)).toBe(false);
    // Back to following the system, which now asks.
    await select.selectOption("system");
    expect(await reduced(page)).toBe(true);
    await closeSettings(page);
  });
});
