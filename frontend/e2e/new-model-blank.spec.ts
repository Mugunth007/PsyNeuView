/**
 * New Model opens to a blank canvas (#704).
 *
 * The name box is filled with `new_model_N`, the first number not used by a
 * model file in the folder, and selected, so Enter takes it; a name that
 * isn't a Python name, or is taken, is refused as you type. The model is one
 * empty Composition: no nodes, a centred hint with a button that opens the
 * Components panel, and Run, Learn and show_graph saying "Add a
 * node to … this model" with no error. The first component placed goes into
 * that composition, and the hint goes. "Simple pathway" is still offered.
 *
 * Each test points the project folder at a fresh directory of its own, so the
 * suggested number is known, and puts the folder back after.
 */
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { mutatingTest as test, expect } from "./test-base";
import { clickEmptyCanvas } from "./tourDriver";

type Page = import("@playwright/test").Page;

async function inFreshFolder(page: Page, body: (dir: string) => Promise<void>) {
  const dir = mkdtempSync(path.join(realpathSync(tmpdir()), "new-model-704-"));
  const set = await (await page.request.post("/api/test/models-dir", { data: { path: dir } })).json();
  try {
    await body(dir);
  } finally {
    await page.request.post("/api/test/models-dir", { data: { path: set.previous } });
  }
}

async function openNewModelPrompt(page: Page) {
  await page.getByTestId("open-menu").click();
  await page.getByTestId("open-menu-new-model").click();
  const prompt = page.getByTestId("prompt-modal");
  await expect(prompt).toBeVisible();
  return prompt;
}

test.describe("New Model starts blank (#704)", { tag: "@ci" }, () => {
  test("Enter takes new_model_1: no nodes, the hint, and Run says to add a node; the first node clears the hint", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await inFreshFolder(page, async (dir) => {
      await page.goto("/");
      const prompt = await openNewModelPrompt(page);
      const name = prompt.getByTestId("prompt-modal-input");
      // Pre-filled and selected: Enter takes it as it is.
      await expect(name).toHaveValue("new_model_1");
      expect(await name.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, "new_model_1".length]);
      await expect(prompt.getByRole("radio", { name: "Blank" })).toBeChecked();
      await name.press("Enter");

      await expect(page.getByTestId("model-name")).toContainText("new_model_1", { timeout: 60_000 });
      const source = readFileSync(path.join(dir, "new_model_1.py"), "utf8");
      expect(source).toContain("new_model_1 = pnl.Composition(name='new_model_1')");
      expect(source).not.toContain("add_node");

      const hint = page.getByTestId("canvas-empty-hint");
      await expect(hint).toBeVisible();
      await expect(hint).toContainText("Add components from the Components panel, or drag one onto the canvas");
      await expect(page.locator(".react-flow__node")).toHaveCount(0);
      // Diagnostics take a model with no nodes in their stride.
      const diag = await page.evaluate(async () => (await (window as any).__pnvDiagnostics()).state);
      expect(diag).toBeTruthy();

      // Run: a plain state, no error, nothing to press.
      await page.getByTestId("tab-run").click();
      const run = page.getByTestId("panel-run");
      await expect(run.getByTestId("empty-model-state")).toHaveText(/Add a node to run this model\./);
      await expect(page.getByText("Model Error")).toHaveCount(0);
      // The Inspector's schedule alike.
      await page.getByTestId("tab-inspector").click();
      await expect(page.getByTestId("schedule-empty")).toHaveText("With no nodes yet, there is nothing to schedule.");

      // The hint's button opens the Components panel, with the cursor in its search.
      await hint.getByTestId("canvas-empty-open-components").click();
      const palette = page.getByTestId("palette-sidebar");
      const search = palette.getByPlaceholder("Search components…");
      await expect(search).toBeFocused();

      // The first node: added to that composition, and the hint goes.
      await search.fill("TransferMechanism");
      await palette.locator('[data-testid="palette-item"][data-type="TransferMechanism"]').first().click();
      await clickEmptyCanvas(page);
      await expect(page.locator('.react-flow__node[data-id^="New_TransferMechanism_1"]')).toBeVisible({ timeout: 30_000 });
      await expect(hint).toHaveCount(0);
      await expect(run.getByTestId("empty-model-state")).toHaveCount(0);
      await expect.poll(() => readFileSync(path.join(dir, "new_model_1.py"), "utf8"), { timeout: 10_000 })
        .toContain("new_model_1.add_node(New_TransferMechanism_1)");
    });
  });

  test("with new_model_1.py there it suggests new_model_2, and refuses a taken or non-Python name", async ({ page }) => {
    await inFreshFolder(page, async (dir) => {
      writeFileSync(path.join(dir, "new_model_1.py"), "import psyneulink as pnl\n");
      await page.goto("/");
      const prompt = await openNewModelPrompt(page);
      const name = prompt.getByTestId("prompt-modal-input");
      await expect(name).toHaveValue("new_model_2");
      const ok = prompt.getByRole("button", { name: "OK" });
      await expect(ok).toBeEnabled();

      await name.fill("new_model_1");
      await expect(prompt.getByTestId("prompt-modal-problem")).toHaveText("new_model_1.py is already in this folder.");
      await expect(ok).toBeDisabled();
      await name.fill("2nd model");
      await expect(prompt.getByTestId("prompt-modal-problem")).toBeVisible();
      await expect(ok).toBeDisabled();
      // Enter does nothing while the name can't be used.
      await name.press("Enter");
      await expect(prompt).toBeVisible();

      await name.fill("my_pathway");
      await expect(prompt.getByTestId("prompt-modal-problem")).toHaveCount(0);
      await prompt.getByRole("radio", { name: /Simple pathway/ }).check();
      await ok.click();
      await expect(page.locator('.react-flow__node[data-id^="input_node"]')).toBeVisible({ timeout: 60_000 });
      await expect(page.locator('.react-flow__node[data-id^="output_node"]')).toBeVisible();
      await expect(page.getByTestId("canvas-empty-hint")).toHaveCount(0);
    });
  });
});
