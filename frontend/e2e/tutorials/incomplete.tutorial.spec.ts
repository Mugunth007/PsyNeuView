/**
 * Tutorial capture + verification — "Incomplete / broken state handling"
 * (#671, under #662; incomplete-state umbrella #185).
 *
 * Edits a model into an incomplete state — a projection to an undefined node —
 * and verifies PsyNeuView degrades gracefully: it renders what it can (the
 * defined node), draws a phantom endpoint + dangling projection for the missing
 * piece, and surfaces the problem, instead of failing. Before the save, the
 * live preview holds the last graph that built and says so.
 *
 * Read-only w.r.t. backend reset.
 */
import { readOnlyTest as test, expect, saveModel } from "../test-base";
import { docsShot } from "../docsShots";

const shot = docsShot("tutorials/assets/incomplete");

// A model whose projection references an undefined node `b` — incomplete.
const INCOMPLETE_SOURCE = [
  "import psyneulink as pnl",
  "",
  "a = pnl.TransferMechanism(name='a')",
  "comp = pnl.Composition(name='incomplete_comp')",
  "comp.add_node(a)",
  "",
  "# b was never defined — this projection dangles:",
  "proj_ab = pnl.MappingProjection(sender=a, receiver=b)",
].join("\n");

test.use({ viewport: { width: 1600, height: 1000 } });

test.describe("Tutorial: Incomplete / broken state handling", () => {
  test("an incomplete model renders gracefully with a phantom endpoint", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("open-menu").click();
    await page.getByTestId("file-menu-open").click(); // the catalogs are in File ▸ Open (#712)
    await page.getByText("Stroop — Basic").click();
    await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 30000 });

    // Edit into an incomplete state.
    const editor = page.locator(".cm-content");
    await editor.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(INCOMPLETE_SOURCE);

    // While the edit is unsaved, the live preview finds the undefined name
    // and holds the last graph that built, saying so (#256), rather than
    // quietly showing a graph that no longer matches the code.
    const stale = page.getByText("Showing the last version that built.");
    await expect(stale).toBeVisible({ timeout: 15000 });

    // Save builds what it can. Saved with the toolbar button, not the
    // keyboard: Playwright's "ControlOrMeta+s" sends ⌘S on a Mac, but the
    // emulated Desktop Chrome reports Windows, where the app saves on Ctrl+S,
    // so on a Mac the keypress never saved and only the preview ran (#394).
    await saveModel(page);

    // Graceful degradation: the defined node renders, the missing endpoint is a
    // phantom dangling node, and the problem is surfaced — app stays usable.
    await expect(page.locator('.react-flow__node[data-id="a"]')).toBeVisible({ timeout: 30000 });
    await expect(page.locator('.react-flow__node[data-id^="__dangling__"]')).toBeVisible();
    await expect(page.getByText(/dangling projection/i).first()).toBeVisible();
    await expect(stale).toBeHidden();

    await page.waitForTimeout(500);
    await page.screenshot({ path: shot("01-incomplete.png") });
  });
});
