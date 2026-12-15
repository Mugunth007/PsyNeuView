/**
 * Notices never move the graph, and never cover a node (#533).
 *
 * A scratch copy of Botvinick at 1440 px, run once so its trace bar is in
 * (that is a real change of space, and re-fits). Saving shows the status
 * strip ("Saving code and re-introspecting model…"); running again shows it
 * too ("Running…"); Redo with nothing to redo shows a toast. Through both, the graph's zoom and pan stay
 * exactly as they were (read many times while they come and go), and no
 * node is under a notice or the status strip at any reading.
 *
 * Both used to take room: the status strip was a row of its own, so the
 * canvas shrank for the length of a save or a run and the graph was fitted
 * again, twice.
 */
import { mutatingTest as test, expect, closePalette, showSaveButton } from "./test-base";
import type { Page } from "@playwright/test";
import path from "path";
import { fileURLToPath } from "url";
import { copyFileSync, mkdtempSync } from "fs";
import { tmpdir } from "os";
import { nodesUnderOverlays } from "../src/utils/canvasFreeSpace";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.resolve(__dirname, "..", "..", "backend", "reference_models", "Botvinick_conflict_monitoring_model.py");

function scratchModel(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "pnv-notices-"));
  const to = path.join(dir, "botvinick_notices.py");
  copyFileSync(SOURCE, to);
  return to;
}

/** The view, and any node under a notice or the status strip, right now. */
const read = (page: Page) =>
  page.evaluate(() => {
    const box = (r: DOMRect) => ({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom });
    const m = new DOMMatrix(getComputedStyle(document.querySelector(".react-flow__viewport")!).transform);
    const canvas = document.querySelector('[data-testid="graph-canvas-viewport"]')!.getBoundingClientRect();
    const nodes = [...document.querySelectorAll(".react-flow__node")]
      .map((n) => {
        const r = n.getBoundingClientRect();
        return {
          id: n.getAttribute("data-id") ?? "",
          x0: Math.max(r.left, canvas.left),
          y0: Math.max(r.top, canvas.top),
          x1: Math.min(r.right, canvas.right),
          y1: Math.min(r.bottom, canvas.bottom),
        };
      })
      .filter((b) => b.x1 > b.x0 && b.y1 > b.y0);
    const notices = [...document.querySelectorAll('[data-testid="notification"], [data-testid="status-bar"]')]
      .map((n) => box(n.getBoundingClientRect()))
      .filter((b) => b.x1 > b.x0 && b.y1 > b.y0);
    return { view: [m.e, m.f, m.a], nodes, notices, shown: notices.length };
  });

/** Read every 50 ms while `action` runs and for `afterMs` after it. */
async function watch(page: Page, action: () => Promise<void>, afterMs: number) {
  const readings: Awaited<ReturnType<typeof read>>[] = [];
  let done = false;
  const sampler = (async () => {
    while (!done) {
      readings.push(await read(page));
      await page.waitForTimeout(50);
    }
  })();
  await action();
  await page.waitForTimeout(afterMs);
  done = true;
  await sampler;
  return readings;
}

// The toolbar's Save button is hidden by default (#772); this spec uses it.
test.beforeEach(async ({ page }) => showSaveButton(page));

test.describe("notices never move the graph (#533)", { tag: "@ci" }, () => {
  test("saving and running leave the graph's zoom and pan alone, and no node under a notice", async ({ page }) => {
    test.setTimeout(180_000);
    const model = scratchModel();
    await page.addInitScript(() => {
      localStorage.setItem("psyneuview_layout_code_visible", "true");
      localStorage.setItem("psyneuview_layout_bottom_visible", "true");
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.getByTestId("open-menu").click();
    await page.getByTestId("open-menu-open-from-path").click();
    const prompt = page.locator('input[placeholder*="/path/to/model.py"]');
    await prompt.fill(model);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/model/load") && r.ok(), { timeout: 60_000 }),
      prompt.press("Enter"),
    ]);
    await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });
    await closePalette(page);
    // An edit to save; let its preview land and the notices from opening go.
    await page.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText("\n# an edit to save\n");
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled({ timeout: 30_000 });
    // A first run brings in the trace bar, a real change of space (the panel
    // grows by it and the graph re-fits); the run watched below only shows
    // notices.
    await page.getByTestId("tab-run").click();
    await page.getByRole("button", { name: /Run Model/ }).click();
    await expect(page.getByTestId("trace-bar")).toBeVisible({ timeout: 90_000 });
    await page.locator(".react-flow__controls-fitview").click();
    await page.waitForTimeout(1500);
    const start = (await read(page)).view;

    // Save: the status strip, "Saving code and re-introspecting model…".
    const saving = await watch(
      page,
      async () => {
        await page.getByRole("button", { name: "Save", exact: true }).click();
        await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled({ timeout: 30_000 });
      },
      1500,
    );
    expect(saving.some((r) => r.shown > 0), "the status strip showed while saving").toBe(true);

    // Run again: the status strip while it runs.
    const running = await watch(
      page,
      async () => {
        await page.getByRole("button", { name: /Run Model/ }).click();
        await expect(page.getByTestId("run-trial-card-1")).toBeVisible({ timeout: 90_000 });
      },
      1500,
    );

    // A toast: Redo with nothing to redo says "Nothing to redo".
    const toast = await watch(
      page,
      async () => {
        await page.locator(".react-flow__pane").click({ position: { x: 300, y: 5 } });
        await page.keyboard.press("ControlOrMeta+Shift+z");
        await expect(page.getByTestId("notification").filter({ hasText: "Nothing to redo" })).toBeVisible();
      },
      1000,
    );
    expect(toast.some((r) => r.shown > 0), "the toast showed").toBe(true);

    for (const [what, readings] of [["saving", saving], ["running", running], ["a toast", toast]] as const) {
      for (const r of readings) {
        expect(r.view, `${what}: the graph's zoom and pan are unchanged`).toEqual(start);
        expect(nodesUnderOverlays(r.nodes, r.notices), `${what}: no node under a notice`).toEqual([]);
      }
    }
  });
});
