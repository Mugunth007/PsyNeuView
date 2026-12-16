/**
 * The Run panel can dock on the right (#533).
 *
 * Botvinick at 1440 px:
 *  - the bottom panel starts at the bottom (the default);
 *  - the dock button on its tab bar puts it on the right: the graph keeps the
 *    full height of the workspace, the panel's edge tab sits on its left edge,
 *    Run's inputs and results stack in one column, and a run steps as before
 *    with the trace bar at the top of the panel;
 *  - the line between them drags to resize, and the graph re-fits;
 *  - the choice is remembered over a reload, and Settings ▸ Appearance shows
 *    and changes the same setting.
 */
import { mutatingTest as test, expect, closePalette } from "./test-base";
import type { Page } from "@playwright/test";
import path from "path";
import { fileURLToPath } from "url";
import { nodesUnderOverlays } from "../src/utils/canvasFreeSpace";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MODEL = path.resolve(__dirname, "..", "..", "backend", "reference_models", "Botvinick_conflict_monitoring_model.py");

async function openBotvinick(page: Page) {
  await page.getByTestId("open-menu").click();
  await page.getByTestId("open-menu-open-from-path").click();
  const prompt = page.locator('input[placeholder*="/path/to/model.py"]');
  await prompt.fill(MODEL);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/model/load") && r.ok(), { timeout: 60_000 }),
    prompt.press("Enter"),
  ]);
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });
}

async function box(page: Page, testId: string) {
  return (await page.getByTestId(testId).boundingBox())!;
}

interface RunRowWatch {
  __runRowWatch: { frames: number; smallestGap: number };
}

/**
 * In every frame, the space between the pinned Run row and the first result
 * card. A finished run scrolls smoothly to the card, so the two have to be
 * read in the same frame: read one after the other, on a slow computer, the
 * row is where it was and the card where it has got to (#774).
 */
async function watchRunRowAndCard(page: Page) {
  await page.evaluate(() => {
    const watch = { frames: 0, smallestGap: Infinity };
    (window as unknown as RunRowWatch).__runRowWatch = watch;
    const look = () => {
      const row = document.querySelector('[data-testid="run-sticky-row"]');
      const card = document.querySelector('[data-testid="run-trial-card-1"]');
      if (row && card) {
        watch.frames += 1;
        watch.smallestGap = Math.min(watch.smallestGap, card.getBoundingClientRect().top - row.getBoundingClientRect().bottom);
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}

/**
 * The scroll to the first card is over: the card is wholly in view, and the
 * panel has stood still for 10 frames. Polled from here, as waitForFunction
 * takes the promise itself for a yes.
 */
async function runPanelSettled(page: Page) {
  const settled = () =>
    page.evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          const panel = document.querySelector('[data-testid="run-panel"]')!;
          const at = panel.scrollTop;
          let still = 0;
          const look = () => {
            const p = panel.getBoundingClientRect();
            const c = document.querySelector('[data-testid="run-trial-card-1"]')!.getBoundingClientRect();
            if (panel.scrollTop !== at || c.top < p.top - 1 || c.bottom > p.bottom + 1) return resolve(false);
            if (++still >= 10) return resolve(true);
            requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        }),
    );
  await expect.poll(settled, { message: "the scroll to the first result has ended", timeout: 20_000 }).toBe(true);
}

test.describe("the Run panel docks on the right (#533)", { tag: "@ci" }, () => {
  test("dock right: the graph keeps its full height and the Run panel works", async ({ page }) => {
    test.setTimeout(180_000);
    await page.addInitScript(() => {
      localStorage.setItem("psyneuview_layout_code_visible", "false");
      localStorage.setItem("psyneuview_layout_bottom_visible", "true");
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await openBotvinick(page);
    await closePalette(page);

    // The default: at the bottom.
    const dock = page.getByTestId("bottom-panel-dock");
    await expect(dock).toHaveAttribute("data-dock", "bottom");
    const inner = await box(page, "split-inner");
    const bottomCanvas = await box(page, "graph-canvas-viewport");
    expect(bottomCanvas.height).toBeLessThan(inner.height - 100);

    // Dock it on the right.
    await dock.click();
    await expect(dock).toHaveAttribute("data-dock", "right");
    const panel = (await page.locator("#pnv-pane-bottom").boundingBox())!;
    const pane = (await page.getByTestId("graph-canvas").boundingBox())!;
    // Beside the graph, which has the split's full height.
    expect(panel.x).toBeGreaterThanOrEqual(pane.x + pane.width - 1);
    expect(Math.abs(pane.height - inner.height)).toBeLessThanOrEqual(2);
    expect(Math.abs(panel.height - inner.height)).toBeLessThanOrEqual(2);
    // The edge tab sits on the panel's left edge, centred top to bottom.
    const tab = await box(page, "bottom-panel-collapse");
    expect(Math.abs(tab.x + tab.width - panel.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(tab.y + tab.height / 2 - (panel.y + panel.height / 2))).toBeLessThanOrEqual(2);

    // Run: the inputs and results stack in one column; stepping works.
    await page.getByTestId("tab-run").click();
    await expect(page.getByTestId("run-columns")).toHaveAttribute("data-stacked", "true");
    await watchRunRowAndCard(page);
    await page.getByRole("button", { name: /Run Model/ }).click();
    await expect(page.getByTestId("run-trial-card-1")).toBeVisible({ timeout: 90_000 });
    await runPanelSettled(page);
    // The results come below the inputs, and the pinned Run row never covers
    // them: in no frame, from the card's first to the end of the scroll to it.
    const seen = await page.evaluate(() => (window as unknown as RunRowWatch).__runRowWatch);
    expect(seen.frames).toBeGreaterThan(0);
    expect(seen.smallestGap, "results below the inputs").toBeGreaterThan(0);
    const card = await box(page, "run-trial-card-1");
    expect(card.x + card.width).toBeLessThanOrEqual(panel.x + panel.width + 1);
    const bar = page.getByTestId("trace-bar");
    await expect(bar).toHaveAttribute("data-dock", "panel");
    const barBox = (await bar.boundingBox())!;
    expect(barBox.x).toBeGreaterThanOrEqual(panel.x - 1);
    await page.getByTestId("trace-next-step").click();
    await page.getByTestId("trace-next-step").click();
    await expect(page.locator('.react-flow__node:has([data-step-active="true"])').first()).toBeVisible();

    // The graph still fills its pane, nothing under an overlay.
    await page.locator(".react-flow__controls-fitview").click();
    await page.waitForTimeout(400);
    const read = () =>
      page.evaluate(() => {
        const b = (r: DOMRect) => ({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom });
        const canvas = document.querySelector('[data-testid="graph-canvas-viewport"]')!;
        return {
          canvas: b(canvas.getBoundingClientRect()),
          nodes: [...document.querySelectorAll(".react-flow__node")].map((n) => ({ id: n.getAttribute("data-id") ?? "", ...b(n.getBoundingClientRect()) })),
          overlays: [...canvas.querySelectorAll(".react-flow__controls, [data-pnv-canvas-overlay]")].map((o) => b(o.getBoundingClientRect())),
        };
      });
    const before = await read();
    expect(nodesUnderOverlays(before.nodes, before.overlays)).toEqual([]);

    // Drag the line between them: the panel widens and the graph re-fits.
    // On the line itself, the panel's left edge, well away from the tab.
    const edge = (await page.locator("#pnv-pane-bottom").boundingBox())!;
    const x = edge.x;
    const y = edge.y + edge.height * 0.25;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 100, y, { steps: 4 });
    await page.mouse.move(x - 200, y, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(600);
    const wider = (await page.locator("#pnv-pane-bottom").boundingBox())!;
    expect(wider.width).toBeGreaterThan(panel.width + 150);
    const after = await read();
    for (const n of after.nodes) {
      expect(n.x0 >= after.canvas.x0 - 1 && n.x1 <= after.canvas.x1 + 1, `${n.id} on the narrower canvas`).toBe(true);
    }

    // Remembered over a reload, and the setting shows it.
    await page.reload();
    await expect(page.getByTestId("bottom-panel-dock")).toHaveAttribute("data-dock", "right");
    const reloaded = (await page.locator("#pnv-pane-bottom").boundingBox())!;
    expect(Math.abs(reloaded.width - wider.width)).toBeLessThanOrEqual(3);
    await page.getByTestId("settings-button").click();
    await expect(page.getByTestId("settings-panel")).toBeVisible();
    await page.getByTestId("settings-section-appearance").click();
    const setting = page.getByTestId("setting-bottom-panel-dock");
    await setting.scrollIntoViewIfNeeded();
    await expect(setting).toHaveValue("right");
    await setting.selectOption("bottom");
    await expect(page.getByTestId("bottom-panel-dock")).toHaveAttribute("data-dock", "bottom");
  });
});
