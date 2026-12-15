/**
 * The toolbar always says which model is open, as the menu names it (#422).
 *
 * Every Reference Model opened from the Open menu shows its exact menu title
 * on the title's first line and its file name on the second, with the words
 * "Reference Model" (#599); the window title is the label. A PsyNeuLink
 * Library model says "PsyNeuLink Library" and, being the same model as a
 * Reference Model, carries that model's label; a user's own file is named by
 * its file, with its folder, which says where it is from. The model card has
 * everything in full.
 */
import { copyFileSync, mkdirSync } from "fs";
import path from "path";
import type { Page } from "@playwright/test";
import { mutatingTest as test, expect } from "./test-base";
import { fixturePath } from "./fixtures";

interface Ref { name: string; title: string }

async function openMenu(page: Page) {
  if (!(await page.getByTestId("open-menu-list").isVisible())) await page.getByTestId("open-menu").click();
}

async function openByPath(page: Page, file: string) {
  await openMenu(page);
  await page.getByTestId("open-menu-open-from-path").click();
  const prompt = page.locator('input[placeholder*="/path/to/model.py"]');
  await prompt.fill(file);
  await prompt.press("Enter");
  await page.getByRole("button", { name: /^Skip$/ }).click({ timeout: 3000 }).catch(() => {});
}

async function expectTitle(page: Page, label: string, second: { file?: string; folder?: string }, source: string | null) {
  await expect(page.getByTestId("model-title-label")).toHaveText(label, { timeout: 90_000 });
  if (second.file) await expect(page.getByTestId("model-title-file")).toHaveText(second.file);
  if (second.folder) await expect(page.getByTestId("model-title-folder")).toContainText(second.folder);
  if (source) await expect(page.getByTestId("model-title-source")).toHaveText(`· ${source}`);
  else await expect(page.getByTestId("model-title-source")).toHaveCount(0);
}

test.describe("which model is open (#422)", { tag: "@ci" }, () => {
  test.beforeEach(async ({ page }) => {
    // Wide enough that no label is shortened.
    await page.setViewportSize({ width: 1920, height: 900 });
  });

  test("every Reference Model shows its menu title and file", async ({ page }) => {
    test.setTimeout(600_000);
    const refs = (await (await page.request.get("/api/reference-models")).json()).models as Ref[];
    expect(refs.length).toBeGreaterThan(0);
    await page.goto("/");
    for (const ref of refs) {
      await openMenu(page);
      // The catalogs are in File ▸ Open (#712).
      if (!(await page.getByTestId("file-menu-open-list").isVisible())) await page.getByTestId("file-menu-open").click();
      await page.getByTestId("open-menu-list").locator(`[data-catalog-label="${ref.title}"]`).click();
      await expectTitle(page, ref.title, { file: `${ref.name}.py` }, "Reference Model");
      await expect(page).toHaveTitle(`${ref.title} — PsyNeuView`);
      await expect(page.getByTestId("model-title")).toHaveAttribute("data-tip", new RegExp(`${ref.name}\\.py`));
    }
  });

  test("a Library model carries the Reference Model's label, and says PsyNeuLink Library", async ({ page }) => {
    const lib = (await (await page.request.get("/api/library-models")).json()).models as { name: string; title: string; path: string }[];
    const refs = (await (await page.request.get("/api/reference-models")).json()).models as Ref[];
    const same = lib.find((m) => m.name === "Cohen_Huston1994");
    test.skip(!same, "the active PsyNeuLink has no Library");
    const ref = refs.find((r) => r.name === "Cohen_Huston1994")!;
    expect(same!.title).toBe(ref.title); // one name everywhere
    await page.goto("/");
    await openByPath(page, same!.path);
    await expectTitle(page, ref.title, { file: path.basename(same!.path) }, "PsyNeuLink Library");
  });

  test("a user's own file is named by its file, with its folder", async ({ page }) => {
    const deep = path.join(process.env.PW_SESSION_TMP ?? "/tmp", "models", "research", "2026", "stroop-variants");
    mkdirSync(deep, { recursive: true });
    const mine = path.join(deep, "my_stroop_experiment.py");
    copyFileSync(fixturePath("two_mech_projection"), mine);
    await page.goto("/");
    await openByPath(page, mine);
    await expectTitle(page, "my_stroop_experiment.py", { folder: "stroop-variants" }, null);
    await expect(page).toHaveTitle("my_stroop_experiment.py — PsyNeuView");

    // The model card has everything in full.
    await page.getByTestId("model-title").click();
    const card = page.getByTestId("model-card");
    await expect(card).toBeVisible();
    await expect(card.getByTestId("model-card-source")).toHaveText(/Your own file/);
    await expect(card.getByTestId("model-card-path")).toContainText("research/2026/stroop-variants/my_stroop_experiment.py");
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
  });
});
