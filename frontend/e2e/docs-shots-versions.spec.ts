/**
 * Docs pictures for Versions and recovery (#722): docs/versions-and-recovery.md.
 *
 *   - docs/assets/versions-and-recovery/consent.png: the one-time question
 *     on the first edit;
 *   - docs/assets/versions-and-recovery/versions-panel.png: File ▸
 *     Versions… with the editor compared with a version;
 *   - docs/assets/versions-and-recovery/recovery.png: the recovery card;
 *   - docs/assets/versions-and-recovery/settings.png: Settings ▸ General ▸
 *     Model files ▸ Versions.
 *
 * The behaviour is tested by checkpoints.spec.ts; this only takes pictures,
 * so it is skipped unless PNV_DOCS_SHOTS=1 (#477). Run:
 *
 *   PNV_DOCS_SHOTS=1 npx playwright test e2e/docs-shots-versions.spec.ts
 *
 * Not in CI: pictures only: it retakes the docs' pictures; the behaviour is tested by checkpoints.spec.ts.
 */
import { readOnlyTest as test, expect, saveModel } from "./test-base";
import { readFileSync, utimesSync, writeFileSync, mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { fixturePath } from "./fixtures";
import { DOCS_SHOTS_HINT, DOCS_SHOTS_ON, docsShotsDir } from "./docsShots";

type Page = import("@playwright/test").Page;

const DIR = docsShotsDir("assets/versions-and-recovery");
const BASE = readFileSync(fixturePath("two_mech_projection"), "utf8");

function scratchModel() {
  const dir = mkdtempSync(path.join(tmpdir(), "versions-docs-"));
  const file = path.join(dir, "two_mech_projection.py");
  writeFileSync(file, BASE);
  return file;
}

async function openModel(page: Page, model: string) {
  await page.goto("/");
  await page.getByTestId("open-menu").click();
  await page.getByTestId("open-menu-open-from-path").click();
  const prompt = page.locator('input[placeholder*="/path/to/model.py"]');
  await prompt.fill(model);
  await prompt.press("Enter");
  await page.getByRole("button", { name: /^Skip$/ }).click({ timeout: 5000 }).catch(() => {});
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });
}

/** The notices from the steps before would sit over the picture. */
async function clearNotices(page: Page) {
  for (const b of await page.getByTestId("notification-dismiss").all()) await b.click().catch(() => {});
}

async function type(page: Page, text: string) {
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(text);
}

test.describe("docs pictures: Versions and recovery (#722)", () => {
  test.skip(!DOCS_SHOTS_ON, DOCS_SHOTS_HINT);
  test.afterEach(async ({ page }) => {
    await page.request.post("/api/settings/checkpoints", { data: { enabled: false, asked: true } });
  });

  test("the question, Versions, recovery and the settings", async ({ page }) => {
    test.setTimeout(240_000);
    await page.request.post("/api/settings/checkpoints", { data: { enabled: false, asked: false } });
    const model = scratchModel();
    await openModel(page, model);
    await type(page, "\n# trying a stronger projection\n");
    await expect(page.getByTestId("versions-consent")).toBeVisible();
    await page.screenshot({ path: path.join(DIR, "consent.png") });
    await page.getByTestId("versions-consent-yes").click();

    // A version before Save, then more editing: Versions compares the two.
    await saveModel(page);
    await expect.poll(() => readFileSync(model, "utf8")).toContain("# trying a stronger projection");
    await type(page, "# and a note for later\n");
    await page.getByTestId("open-menu").click();
    await page.getByTestId("file-menu-save-version").click();
    await page.getByTestId("save-version-name").fill("before adding learning");
    await page.getByTestId("save-version-save").click();
    await type(page, "# after the named version\n");
    await page.getByTestId("open-menu").click();
    await page.getByTestId("file-menu-versions").click();
    await expect(page.getByTestId("versions-row")).toHaveCount(2);
    await page.getByTestId("versions-row").nth(1).click();
    await expect(page.getByTestId("versions-diff")).toBeVisible();
    await clearNotices(page);
    await page.screenshot({ path: path.join(DIR, "versions-panel.png") });
    await page.getByTestId("versions-close").click();

    // Recovery: unsaved edits kept newer than the file, then the model reopened.
    const old = new Date(Date.now() - 10 * 60_000);
    utimesSync(model, old, old);
    await page.request.post("/api/checkpoints", {
      data: { file_path: model, source: `${readFileSync(model, "utf8")}# typed before the window closed\n`, reason: "editing" },
    });
    await openModel(page, model);
    await expect(page.getByTestId("versions-recovery")).toBeVisible();
    await clearNotices(page);
    await page.screenshot({ path: path.join(DIR, "recovery.png") });
    await page.getByTestId("versions-recovery-keep").click();

    await page.getByTestId("settings-button").click();
    await page.getByTestId("settings-section-general").click();
    await page.getByTestId("settings-versions").scrollIntoViewIfNeeded();
    await clearNotices(page);
    await page.screenshot({ path: path.join(DIR, "settings.png") });
  });
});
