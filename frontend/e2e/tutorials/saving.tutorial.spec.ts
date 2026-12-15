/**
 * Tutorial capture + verification — "Saving & exporting a model" (#687, #662).
 *
 * Verifies the Save flow (the toolbar Save button enables when there are unsaved
 * changes and disables once saved), the unified "Save a copy as…" dialog,
 * which offers the .py copy plus export formats (.pnlproject, MDF YAML/JSON),
 * and File ▸ Save a version… and Versions… (#722).
 *
 * Does NOT confirm "Save a copy as…" (that would write a new file / trigger a
 * download); it only verifies the formats are offered, then cancels.
 *
 * Read-only w.r.t. backend reset (Save overwrites the loaded working copy).
 */
import { readOnlyTest as test, expect, showSaveButton } from "../test-base";
import { docsShot } from "../docsShots";

const shot = docsShot("tutorials/assets/saving");

// The toolbar's Save button is hidden by default (#772); this spec uses it.
test.beforeEach(async ({ page }) => showSaveButton(page));

test.use({ viewport: { width: 1500, height: 1000 } });

test.describe("Tutorial: Saving & exporting a model", () => {
  test("Save persists changes; Save-a-copy offers export formats", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("open-menu").click();
    await page.getByTestId("file-menu-open").click(); // the catalogs are in File ▸ Open (#712)
    await page.getByText("Stroop — Basic").click();
    await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 30000 });

    const saveBtn = page.getByRole("button", { name: "Save", exact: true });
    // No unsaved changes yet → Save is disabled. Allow the post-load dirty state
    // to settle (it can lag the graph render on a slow CI runner) rather than
    // asserting on the default 5s window (#160).
    await expect(saveBtn).toBeDisabled({ timeout: 15000 });

    // Make an edit → Save enables.
    const editor = page.locator(".cm-content");
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("\n# edited in the saving tutorial\n");
    await expect(saveBtn).toBeEnabled();
    await page.screenshot({ path: shot("01-unsaved-changes.png") });

    // Save → persists; the button disables again. The save round-trip can lag
    // on a loaded CI runner, so allow the same 15s settle window as the initial
    // disabled assertion above rather than the tighter 10s (#887 hardened the
    // first assertion but missed this one; it flaked on #893's gate).
    await saveBtn.click();
    await expect(saveBtn).toBeDisabled({ timeout: 15000 });

    // "Save a copy as…" — one dialog for a .py copy and export formats. The
    // formats live in a <select>, so assert on its contents (options are in the
    // DOM even while the dropdown is collapsed).
    await page.getByTestId("open-menu").click(); // Save a copy as… is in File (#712)
    await page.getByTestId("toolbar-save-copy").click();
    const formatSelect = page.locator("select").filter({ hasText: "MDF (YAML)" });
    await expect(formatSelect).toBeVisible({ timeout: 10000 });
    await expect(formatSelect).toContainText("PsyNeuLink source");
    await expect(formatSelect).toContainText("PsyNeuView Project");
    await expect(formatSelect).toContainText("MDF (JSON)");
    await page.screenshot({ path: shot("02-save-copy-dialog.png") });
    await page.getByRole("button", { name: "Cancel" }).click();

    // Versions (#722): Save a version… keeps the editor's code by name, and
    // Versions… compares it with the editor. Neither writes the file.
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("# trying something\n");
    await page.getByTestId("open-menu").click();
    await expect(page.getByTestId("file-menu-versions")).toBeVisible();
    await page.getByTestId("file-menu-save-version").hover();
    await page.screenshot({ path: shot("03-file-menu-versions.png") });
    await page.getByTestId("file-menu-save-version").click();
    await page.getByTestId("save-version-name").fill("before trying something");
    await page.getByTestId("save-version-save").click();
    await expect(page.getByTestId("save-version-dialog")).toHaveCount(0);
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("# and something else\n");
    await page.getByTestId("open-menu").click();
    await page.getByTestId("file-menu-versions").click();
    await expect(page.getByTestId("versions-panel")).toBeVisible();
    await expect(page.getByTestId("versions-row-name").first()).toHaveText("before trying something");
    await expect(page.getByTestId("versions-diff")).toContainText("# and something else");
    // The notices from loading and saving the version would cover the panel's ×.
    for (const b of await page.getByTestId("notification-dismiss").all()) await b.click().catch(() => {});
    await page.screenshot({ path: shot("04-versions-panel.png") });
    await page.getByTestId("versions-close").click();
    await expect(page.getByTestId("versions-panel")).toHaveCount(0);
  });
});
