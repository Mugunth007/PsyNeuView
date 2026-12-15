/**
 * Whether a file is in the standard format is said in plain words, not as an
 * orange FREE-FORM tag (#523).
 *
 * A reference model that is an ordinary Python script: the toolbar's tag says
 * "Python script · not standard format", and a click on it says what that
 * means and offers Convert to Standard Format, which asks first; the model
 * card (click the model's name) says the same. A file in the standard format
 * says "Standard format".
 *
 * The second test is not a test: with PNV_FORMAT_REVIEW_DIR set it saves the
 * toolbar and the explanation for the owner to look at.
 */
import { mkdirSync } from "fs";
import type { Page } from "@playwright/test";
import { mutatingTest as test, expect } from "./test-base";
import { showModelTags } from "./modelTags";

// The tags are off by default (#599): this spec is about them.
test.beforeEach(async ({ page }) => showModelTags(page));

const SCRIPT = "Conflict Monitoring — Stroop (Botvinick et al. 2001)";
const STANDARD = "Stroop — Basic";

async function openReference(page: Page, title: string) {
  if (!(await page.getByTestId("open-menu-list").isVisible())) await page.getByTestId("open-menu").click();
  await page.getByTestId("file-menu-open").click(); // the catalogs are in File ▸ Open (#712)
  await page.getByTestId("open-menu-list").locator(`[data-catalog-label="${title}"]`).click();
  await expect(page.getByTestId("model-title-label")).toHaveText(title, { timeout: 90_000 });
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 90_000 });
}

test.describe("the file's format, in plain words (#523)", { tag: "@ci" }, () => {
  test("a Python script says so in the model card, with what it means and Convert", async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await openReference(page, SCRIPT);
    // The toolbar's tag says what it is in words; no FREE-FORM.
    await expect(page.getByTestId("app-toolbar").getByText(/free-form/i)).toHaveCount(0);
    const tag = page.getByTestId("format-badge");
    await expect(tag).toHaveAccessibleName("Python script · not standard format");
    await tag.click();
    await expect(page.getByTestId("format-note")).toContainText("not in PsyNeuView's standard format");
    await expect(page.getByTestId("format-note-convert")).toBeVisible();
    await page.getByTestId("format-note").getByRole("button", { name: "Close" }).click();
    await expect(page.getByTestId("format-note")).toHaveCount(0);

    await page.getByTestId("model-title").click();
    const row = page.getByTestId("model-card-format");
    await expect(row).toContainText("Python script");
    await expect(row).toContainText("not in PsyNeuView's standard format");
    await expect(row).toContainText("Model Diagnostics");
    // Convert asks first; Cancel changes nothing.
    await page.getByTestId("model-card-convert").click();
    await expect(page.getByTestId("convert-confirm-dialog")).toBeVisible();
    await page.getByTestId("convert-confirm-dialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId("convert-confirm-dialog")).toHaveCount(0);

    await page.keyboard.press("Escape");
    await openReference(page, STANDARD);
    await page.getByTestId("model-title").click();
    await expect(page.getByTestId("model-card-format")).toContainText("Standard format");
    await expect(page.getByTestId("format-badge")).toHaveAccessibleName("Standard format");
    await expect(page.getByTestId("model-card-convert")).toHaveCount(0);
  });
});

test.describe("format review shots (#523)", () => {
  test("toolbar and the explanation, for review", async ({ page }) => {
    const dir = process.env.PNV_FORMAT_REVIEW_DIR;
    test.skip(!dir, "review shots only: set PNV_FORMAT_REVIEW_DIR");
    test.setTimeout(240_000);
    const out = (dir as string).replace(/^~/, process.env.HOME ?? "~");
    const prefix = process.env.PNV_FORMAT_REVIEW_PREFIX ?? "shot";
    mkdirSync(out, { recursive: true });
    await page.setViewportSize({ width: 1728, height: 900 });
    await page.goto("/");
    await page.addStyleTag({ content: '[data-testid="notification"] { display: none !important; }' });
    await openReference(page, SCRIPT);
    await page.mouse.move(800, 600);
    await page.screenshot({ path: `${out}/${prefix}-1-toolbar.png`, clip: { x: 0, y: 0, width: 1728, height: 120 } });
    const badge = page.getByTestId("format-badge");
    if (await badge.count()) await badge.click();
    else await page.getByTestId("model-title").click();
    await page.screenshot({ path: `${out}/${prefix}-2-explained.png`, clip: { x: 0, y: 0, width: 1728, height: 560 } });
  });
});
