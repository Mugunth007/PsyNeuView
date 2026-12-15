/**
 * Saving moves nothing on the page (#635).
 *
 * A user who keeps reduced motion on reported that the "Saving code and
 * re-introspecting model…" status pushed most of the page down and back up
 * each time it came and went. Since 0.6.18 the status strip lies over the
 * top of the workspace and takes no room (#533, PR #577); this spec holds
 * that for the whole page, not just the graph.
 *
 * A scratch copy of a small model, with every panel showing. One edit, then
 * Save. The page is read every 30 ms from before the save until well after
 * it: the toolbar, the diagnostics bar, the code pane and its editor, the
 * graph canvas, the bottom panel and the Components panel; and the editor's
 * unsaved mark, which is unseen once saved but keeps its place, so the line
 * and column count beside it doesn't jump left on every save. Every reading
 * must be the same, to the pixel, as the one taken before the save, and the
 * status strip must have shown during it.
 *
 * Screenshots (before, during and after) land in `$SHOTS_DIR` when it is set.
 */
import { mutatingTest as test, expect, showSaveButton } from "./test-base";
import type { Page } from "@playwright/test";
import path from "path";
import { copyFileSync, mkdtempSync } from "fs";
import { tmpdir } from "os";
import { fixturePath } from "./fixtures";

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

function scratchModel(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "pnv-635-"));
  const to = path.join(dir, "two_mech_save_shift.py");
  copyFileSync(fixturePath("two_mech_projection"), to);
  return to;
}

/** The parts of the page whose place and size must hold, by selector. */
const PARTS: Record<string, string> = {
  toolbar: '[data-testid="app-toolbar"]',
  diagnosticsBar: ".diagnostics-collapsed-bar",
  codePane: '[data-testid="code-editor-pane"]',
  editor: '[data-testid="code-editor-pane"] .cm-editor',
  // The unsaved mark goes on a save; what follows it in the file line stays.
  unsavedMark: '[data-testid="editor-unsaved-mark"]',
  canvas: '[data-testid="graph-canvas-viewport"]',
  bottomPanel: '[data-testid="bottom-panel-dock"]',
  components: '[data-testid="palette-sidebar"]',
};

/** Each part's box, rounded to a tenth of a pixel; and whether the status strip shows. */
const read = (page: Page) =>
  page.evaluate((parts) => {
    const boxes: Record<string, number[] | null> = {};
    for (const [name, sel] of Object.entries(parts)) {
      const el = document.querySelector(sel);
      if (!el) {
        boxes[name] = null;
        continue;
      }
      const r = el.getBoundingClientRect();
      boxes[name] = [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10);
    }
    const strip = document.querySelector('[data-testid="status-bar"]');
    return { boxes, strip: strip ? strip.textContent ?? "" : null };
  }, PARTS);

// The toolbar's Save button is hidden by default (#772); this spec uses it.
test.beforeEach(async ({ page }) => showSaveButton(page));

test.describe("saving moves nothing on the page (#635)", { tag: "@ci" }, () => {
  test("the editor, canvas and panels hold still before, during and after a save", async ({ page }) => {
    test.setTimeout(120_000);
    await page.addInitScript(() => {
      localStorage.setItem("psyneuview_layout_code_visible", "true");
      localStorage.setItem("psyneuview_layout_bottom_visible", "true");
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.getByTestId("open-menu").click();
    await page.getByTestId("open-menu-open-from-path").click();
    const prompt = page.locator('input[placeholder*="/path/to/model.py"]');
    await prompt.fill(scratchModel());
    await prompt.press("Enter");
    await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });

    // An edit to save. Let its preview land and the notices from opening go.
    await page.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText("\n# an edit to save\n");
    const save = page.getByRole("button", { name: "Save", exact: true });
    await expect(save).toBeEnabled({ timeout: 30_000 });
    await expect(page.getByTestId("code-editor-pane").getByText("synced", { exact: true })).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(1500);

    const before = await read(page);
    for (const [name, box] of Object.entries(before.boxes)) {
      expect(box, `${name} is on the page`).not.toBeNull();
    }
    expect(before.strip, "no status strip before the save").toBeNull();
    await shot(page, "635-1-before-save");

    // Read every 30 ms while the save runs, and for 2 s after.
    const readings: Awaited<ReturnType<typeof read>>[] = [];
    let done = false;
    let shotDuring = false;
    const sampler = (async () => {
      while (!done) {
        const r = await read(page);
        readings.push(r);
        if (r.strip && !shotDuring) {
          shotDuring = true;
          await shot(page, "635-2-during-save");
        }
        await page.waitForTimeout(30);
      }
    })();
    await save.click();
    await expect(save).toBeDisabled({ timeout: 30_000 });
    await page.waitForTimeout(2000);
    done = true;
    await sampler;
    await shot(page, "635-3-after-save");

    expect(
      readings.some((r) => r.strip?.includes("Saving code and re-introspecting model")),
      "the status strip showed while saving",
    ).toBe(true);
    expect(readings.at(-1)!.strip, "the status strip has gone after the save").toBeNull();
    await expect(page.getByTestId("editor-unsaved-mark")).toBeHidden();
    for (const r of readings) {
      expect(r.boxes, `nothing moved${r.strip ? ` (strip: ${r.strip})` : ""}`).toEqual(before.boxes);
    }
  });
});
