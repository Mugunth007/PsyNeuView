/**
 * Drag the bottom panel to dock it (#533).
 *
 * Botvinick at 1440 px. The empty part of the panel's tab bar is a grip (a
 * move cursor and a tooltip say so):
 *  - a short wiggle on it moves nothing;
 *  - dragging it shows drop strips along the bottom and the right edge, and
 *    dropping on the right docks the panel there (the graph at full height);
 *  - dragging it back to the bottom docks it at the bottom;
 *  - each dock keeps its own size, across the moves and a reload;
 *  - a plain click on a tab still switches tabs.
 *
 * PW_DOCK_SHOTS, if set to a folder, saves pictures of the drop strips
 * mid-drag there.
 */
import { mutatingTest as test, expect, closePalette } from "./test-base";
import type { Page } from "@playwright/test";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MODEL = path.resolve(__dirname, "..", "..", "backend", "reference_models", "Botvinick_conflict_monitoring_model.py");
const SHOTS = process.env.PW_DOCK_SHOTS;

const panelBox = async (page: Page) => (await page.locator("#pnv-pane-bottom").boundingBox())!;
const dockOf = (page: Page) => page.getByTestId("bottom-panel-dock").getAttribute("data-dock");

/** Press on the grip, move to (x, y) in steps, optionally photograph, and drop. */
async function dragGrip(page: Page, x: number, y: number, shot?: string) {
  const grip = (await page.getByTestId("bottom-panel-grip").boundingBox())!;
  const sx = grip.x + grip.width / 2;
  const sy = grip.y + grip.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move((sx + x) / 2, (sy + y) / 2, { steps: 6 });
  await page.mouse.move(x, y, { steps: 6 });
  if (shot && SHOTS) await page.screenshot({ path: path.join(SHOTS, shot) });
  await page.mouse.up();
}

test.describe("drag the bottom panel to dock it (#533)", { tag: "@ci" }, () => {
  test("drag right and back; sizes kept per dock and over a reload; tabs and wiggles unaffected", async ({ page }) => {
    test.setTimeout(180_000);
    await page.addInitScript(() => {
      localStorage.setItem("psyneuview_layout_code_visible", "false");
      localStorage.setItem("psyneuview_layout_bottom_visible", "true");
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.getByTestId("open-menu").click();
    await page.getByTestId("open-menu-open-from-path").click();
    const prompt = page.locator('input[placeholder*="/path/to/model.py"]');
    await prompt.fill(MODEL);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/model/load") && r.ok(), { timeout: 60_000 }),
      prompt.press("Enter"),
    ]);
    await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });
    await closePalette(page);

    // The grip says what it does.
    const grip = page.getByTestId("bottom-panel-grip");
    await expect(grip).toHaveAttribute("data-tip", "Drag to the right or bottom edge to move this panel");
    await expect(grip).toHaveCSS("cursor", "move");
    expect(await dockOf(page)).toBe("bottom");
    const bottomStart = await panelBox(page);

    // A short wiggle is a press, not a drag: nothing moves, no strips.
    const g = (await grip.boundingBox())!;
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await page.mouse.down();
    await page.mouse.move(g.x + g.width / 2 + 3, g.y + g.height / 2 + 2);
    await expect(page.getByTestId("dock-drop-right")).toHaveCount(0);
    await page.mouse.up();
    expect(await dockOf(page)).toBe("bottom");
    expect(await panelBox(page)).toEqual(bottomStart);

    // Drag to the right edge: strips show, the right one lit; drop docks it there.
    const area = (await page.getByTestId("split-inner").boundingBox())!;
    const rightX = area.x + area.width - 30;
    const midY = area.y + area.height * 0.4;
    const grip2 = (await grip.boundingBox())!;
    await page.mouse.move(grip2.x + grip2.width / 2, grip2.y + grip2.height / 2);
    await page.mouse.down();
    await page.mouse.move(rightX - 200, midY, { steps: 6 });
    await page.mouse.move(rightX, midY, { steps: 6 });
    await expect(page.getByTestId("dock-drop-bottom")).toBeVisible();
    await expect(page.getByTestId("dock-drop-right")).toHaveAttribute("data-active", "true");
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "13-drag-to-dock-right-mid-drag-1440.png") });
    await page.mouse.up();
    await expect(page.getByTestId("dock-drop-right")).toHaveCount(0);
    expect(await dockOf(page)).toBe("right");
    const right = await panelBox(page);
    const pane = (await page.getByTestId("graph-canvas").boundingBox())!;
    expect(right.x).toBeGreaterThanOrEqual(pane.x + pane.width - 1);
    expect(Math.abs(pane.height - area.height), "the graph at full height").toBeLessThanOrEqual(2);

    // Resize the right-hand dock; remember its width.
    const edge = right.x;
    const ey = right.y + right.height * 0.25;
    await page.mouse.move(edge, ey);
    await page.mouse.down();
    await page.mouse.move(edge - 60, ey, { steps: 4 });
    await page.mouse.move(edge - 120, ey, { steps: 4 });
    await page.mouse.up();
    const rightWide = await panelBox(page);
    expect(rightWide.width).toBeGreaterThan(right.width + 80);

    // Drag it back to the bottom: the bottom dock's own size comes back.
    await dragGrip(page, area.x + area.width * 0.4, area.y + area.height - 20, "14-drag-to-dock-bottom-mid-drag-1440.png");
    expect(await dockOf(page)).toBe("bottom");
    const bottomAgain = await panelBox(page);
    expect(Math.abs(bottomAgain.height - bottomStart.height)).toBeLessThanOrEqual(2);

    // Dropped in the middle: nothing changes.
    await dragGrip(page, area.x + area.width * 0.4, area.y + area.height * 0.3);
    expect(await dockOf(page)).toBe("bottom");

    // A plain click on a tab still switches tabs.
    await page.getByTestId("tab-run").click();
    await expect(page.getByTestId("panel-run")).toBeVisible();
    await page.getByTestId("tab-learn").click();
    await expect(page.getByTestId("panel-learn")).toBeVisible();
    expect(await dockOf(page)).toBe("bottom");

    // Right again: its widened size is kept; and over a reload.
    await dragGrip(page, rightX, midY);
    expect(await dockOf(page)).toBe("right");
    expect(Math.abs((await panelBox(page)).width - rightWide.width)).toBeLessThanOrEqual(3);
    await page.reload();
    await expect(page.getByTestId("bottom-panel-dock")).toHaveAttribute("data-dock", "right");
    expect(Math.abs((await panelBox(page)).width - rightWide.width)).toBeLessThanOrEqual(3);
  });
});
