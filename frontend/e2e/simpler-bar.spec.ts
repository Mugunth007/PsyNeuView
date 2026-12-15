/**
 * The simpler top bar (#772): the Tutorials and Save buttons are hidden by
 * default, and nothing is lost with them.
 *
 *  - a fresh profile shows neither; Settings ▸ Appearance ▸ Toolbar brings
 *    each back, and someone who had chosen Always for Save keeps it;
 *  - Help ▾ ▸ Tutorials and PsyNeuView ▾ ▸ Tutorials hold one list, and every
 *    walkthrough starts from both, by mouse and by keyboard;
 *  - the orientation's reminder dot is on Help ▾ while the button is hidden;
 *  - with no Save button and autosave off, the ● beside the model's name says
 *    how to save and is read out, ⌘S saves, and replacing the model asks.
 *
 * The Mac app's side of the setting is in mac-native-menus.spec.ts.
 */
import { mutatingTest as test, expect, openTutorials, closeTutorials, showCourse, showTutorialsButton, ORIENTATION_OFFER_KEY } from "./test-base";
import type { Page } from "@playwright/test";
import path from "path";
import { copyFileSync, mkdtempSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { fixturePath } from "./fixtures";
import { modLabel } from "./hostPlatform";
import { loadWalkthrough } from "./tourDriver";

const SAVE_KEY = "psyneuview.toolbar.saveButton";

function scratchModel(name = "simpler_bar.py"): string {
  const to = path.join(mkdtempSync(path.join(tmpdir(), "pnv-772-")), name);
  copyFileSync(fixturePath("two_mech_projection"), to);
  return to;
}

async function askForPath(page: Page, model: string) {
  await page.getByTestId("open-menu").click();
  await page.getByTestId("open-menu-open-from-path").click();
  const prompt = page.locator('input[placeholder*="/path/to/model.py"]');
  await prompt.fill(model);
  await prompt.press("Enter");
}

async function openToolbarSettings(page: Page) {
  await page.getByTestId("settings-button").click();
  await page.getByTestId("settings-section-appearance").click();
  await expect(page.getByTestId("settings-group-toolbar")).toBeVisible();
}

const MENUS = {
  Help: { button: "help-menu-button", row: "help-menu-tutorials" },
  PsyNeuView: { button: "app-menu-button", row: "app-menu-tutorials" },
} as const;
type Menu = keyof typeof MENUS;

async function openByMouse(page: Page, menu: Menu) {
  // With another menu open, reaching the button opens this one already.
  await page.getByTestId(MENUS[menu].button).hover();
  if ((await page.getByTestId(MENUS[menu].row).count()) === 0) await page.getByTestId(MENUS[menu].button).click();
  await page.getByTestId(MENUS[menu].row).hover();
  await expect(page.getByTestId("walkthrough-menu-list")).toBeVisible();
}

/** Only the keyboard: Enter on the menu's button, down to Tutorials, Right into the list. */
async function openByKeyboard(page: Page, menu: Menu) {
  // Away from the bar, so that the pointer opens nothing itself.
  await page.mouse.move(640, 500);
  await page.getByTestId(MENUS[menu].button).focus();
  await page.keyboard.press("Enter");
  await pressUntilFocused(page, MENUS[menu].row, 6);
  await page.keyboard.press("ArrowRight");
  const list = page.getByTestId("walkthrough-menu-list");
  await expect(list).toBeVisible();
  await expect(list.locator("button").first()).toBeFocused();
}

const focusedId = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? null);

async function pressUntilFocused(page: Page, id: string, most: number) {
  // The menu puts the focus on its first row a frame after it opens.
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[role="menu"]'))).toBe(true);
  for (let i = 0; i < most; i++) {
    if ((await focusedId(page)) === id) return;
    await page.keyboard.press("ArrowDown");
  }
  expect(await focusedId(page), `${id} is reached with the down arrow`).toBe(id);
}

/** Every walkthrough's id, in the order the open list shows them. */
const listed = (page: Page) =>
  page
    .getByTestId("walkthrough-menu-list")
    .locator('[data-testid^="walkthrough-group-"] button[data-testid^="walkthrough-"]')
    .evaluateAll((rows) => rows.map((r) => r.getAttribute("data-testid")!));

test.describe("the simpler top bar (#772)", { tag: "@ci" }, () => {
  test("neither button is there at first; each setting brings its own back, and it is remembered", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("help-menu-button")).toBeVisible();
    const tutorials = page.getByTestId("walkthrough-menu");
    const save = page.getByTestId("toolbar-save");
    await expect(tutorials).toHaveCount(0);
    await expect(save).toHaveCount(0);

    await openToolbarSettings(page);
    const showTutorials = page.getByTestId("setting-tutorials-menu");
    const showSave = page.getByTestId("setting-save-button");
    await expect(showTutorials).not.toBeChecked();
    await expect(showSave).not.toBeChecked();
    await showTutorials.check();
    await expect(tutorials).toBeVisible();
    await expect(save).toHaveCount(0);
    await showTutorials.uncheck();
    await expect(tutorials).toHaveCount(0);
    await showSave.check();
    await expect(save).toBeVisible();
    await expect(tutorials).toHaveCount(0);
    await showTutorials.check();

    await page.reload();
    await expect(tutorials).toBeVisible();
    await expect(save).toBeVisible();
    // The button opens the same list, and it is level with View, which it follows.
    const [view, own] = [await page.getByTestId("layout-menu-button").boundingBox(), await tutorials.boundingBox()];
    expect(own!.x).toBeGreaterThan(view!.x);
    expect(own!.y).toBeCloseTo(view!.y, 0);
    await tutorials.click();
    await expect(page.getByTestId("walkthrough-menu-list")).toBeVisible();
  });

  test("someone who chose Always keeps the Save button; Automatic and Never are off", async ({ page }) => {
    for (const [was, count] of [["always", 1], ["auto", 0], ["never", 0]] as const) {
      await page.goto("/");
      await page.evaluate(([k, v]) => localStorage.setItem(k, v), [SAVE_KEY, was]);
      await page.reload();
      await expect(page.getByTestId("help-menu-button")).toBeVisible();
      await expect(page.getByTestId("toolbar-save"), was).toHaveCount(count);
    }
  });

  test("Help, PsyNeuView and the button have one list", async ({ page }) => {
    await showCourse(page);
    await showTutorialsButton(page);
    await page.goto("/");
    const text = () => page.getByTestId("walkthrough-menu-list").innerText();
    await page.getByTestId("walkthrough-menu").click();
    const own = await text();
    expect(own).toContain("The window: the panels");
    for (const menu of ["Help", "PsyNeuView"] as const) {
      await openByMouse(page, menu);
      expect(await text(), menu).toBe(own);
    }
    // A section folded in one is folded in the other.
    await page.getByTestId("tutorials-section-orientation").click();
    await openByMouse(page, "Help");
    await expect(page.getByTestId("tutorials-section-orientation")).toHaveAttribute("aria-expanded", "false");
  });

  // Each half starts every walkthrough once from each menu; between them, both
  // ways from both. No model is opened: a start is the bar showing the
  // walkthrough, and what it opens is the tutorials suite's.
  for (const [menu, other] of [["Help", "PsyNeuView"], ["PsyNeuView", "Help"]] as const) {
    test(`every walkthrough starts from ${menu} by mouse and from ${other} by keyboard`, async ({ page }) => {
      test.setTimeout(240_000);
      await showCourse(page);
      await page.route(/\/api\/(demos\/reset|reference-models\/load|model\/load)/, (r) => r.abort());
      await page.goto("/");
      await openByMouse(page, "Help");
      const ids = await listed(page);
      expect(ids.length).toBeGreaterThan(30);
      await closeTutorials(page);
      const bar = page.getByTestId("tour-bar");
      for (const id of ids) {
        for (const [from, keyboard] of [[menu, false], [other, true]] as const) {
          // No place to resume at, and no walkthrough running to leave.
          await page.evaluate(() => localStorage.removeItem("psyneuview.tutorials.progress"));
          if (keyboard) {
            await openByKeyboard(page, from);
            await pressUntilFocused(page, id, 60);
            await page.keyboard.press("Enter");
          } else {
            await openByMouse(page, from);
            await page.getByTestId(id).click();
          }
          const what = `${id} from ${from} by ${keyboard ? "keyboard" : "mouse"}`;
          await expect(bar, what).toContainText(loadWalkthrough(id.replace("walkthrough-", "")).title);
          await expect(page.getByTestId("walkthrough-menu-list")).toHaveCount(0);
          await page.getByTestId("tour-dismiss").click();
          await expect(bar).toHaveCount(0);
        }
      }
    });
  }

  test("the arrow keys pass over the hidden Tutorials button, and Enter or Right goes into the list", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("layout-menu-button").focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("help-menu-button")).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("layout-menu-button")).toBeFocused();

    // The pointer resting on the row has opened the list already: a key still goes in.
    for (const key of ["Enter", "ArrowRight"]) {
      await page.getByTestId("help-menu-button").click();
      await page.getByTestId("help-menu-tutorials").hover();
      const list = page.getByTestId("walkthrough-menu-list");
      await expect(list).toBeVisible();
      await page.getByTestId("help-menu-tutorials").focus();
      await page.keyboard.press(key);
      await expect(list.locator("button").first()).toBeFocused();
      // Left comes back out to the row.
      await page.keyboard.press("ArrowLeft");
      await expect(list).toHaveCount(0);
      await expect(page.getByTestId("help-menu-tutorials")).toBeFocused();
      await page.keyboard.press("Escape");
    }
  });

  test("the reminder's dot is on Help while the button is hidden, and Don't remind me clears it", async ({ page }) => {
    await page.addInitScript((key) => {
      if (sessionStorage.getItem("reminder-seeded")) return;
      sessionStorage.setItem("reminder-seeded", "1");
      localStorage.setItem(key, "later");
    }, ORIENTATION_OFFER_KEY);
    await page.goto("/");
    const help = page.getByTestId("help-menu-button");
    await expect(help).toHaveAttribute("data-reminder", "true");
    await expect(help).toHaveAttribute("data-tip", /the orientation is waiting for you/);
    await expect(help.getByTestId("tutorials-reminder-dot")).toBeVisible();

    // With the button shown, the dot is on it instead.
    await openToolbarSettings(page);
    await page.getByTestId("setting-tutorials-menu").check();
    await expect(page.getByTestId("walkthrough-menu")).toHaveAttribute("data-reminder", "true");
    await expect(help).not.toHaveAttribute("data-reminder", "true");
    await page.getByTestId("setting-tutorials-menu").uncheck();
    await expect(help).toHaveAttribute("data-reminder", "true");
    await page.keyboard.press("Escape");

    await openTutorials(page);
    await page.getByTestId("walkthrough-offer-reminder-dismiss").click();
    await expect(page.getByTestId("walkthrough-offer-reminder")).toHaveCount(0);
    await expect(help).not.toHaveAttribute("data-reminder", "true");
    await expect(page.getByTestId("tutorials-reminder-dot")).toHaveCount(0);
    await page.reload();
    await expect(help).toBeVisible();
    await expect(help).not.toHaveAttribute("data-reminder", "true");
  });

  test("with no Save button, the ● says how to save and is read out, ⌘S saves, and replacing the model asks", async ({ page }) => {
    test.setTimeout(120_000);
    const model = scratchModel();
    const another = scratchModel("another.py");
    await page.goto("/");
    await askForPath(page, model);
    await expect(page.getByTestId("model-title")).toContainText("simpler_bar.py", { timeout: 60_000 });
    await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("toolbar-save")).toHaveCount(0);
    const dot = page.getByTestId("unsaved-dot");
    const spoken = page.getByTestId("unsaved-announce");
    await expect(dot).toHaveCount(0);
    await expect(spoken).toHaveText("");

    const edit = async (text: string) => {
      await page.locator(".cm-content").click();
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.insertText(`\n${text}\n`);
    };
    await edit("# saved with the key (#772)");
    await expect(dot).toBeVisible();
    const tip = `Not saved yet: ${modLabel("s")} to save. Click to see the changes.`;
    await expect(dot).toHaveAttribute("data-tip", tip);
    await expect(dot).toHaveAttribute("aria-label", tip);
    await expect(spoken).toHaveText(`simpler_bar.py has unsaved changes. ${modLabel("s")} to save.`);
    expect(readFileSync(model, "utf8")).not.toContain("#772");
    // The size it can be noticed and pressed at.
    const box = (await dot.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(24);
    expect(box.height).toBeGreaterThanOrEqual(24);

    await page.keyboard.press("ControlOrMeta+s");
    await expect(dot).toHaveCount(0, { timeout: 30_000 });
    await expect(spoken).toHaveText("");
    await expect.poll(() => readFileSync(model, "utf8")).toContain("# saved with the key (#772)");

    // Opening another model asks first, and staying keeps the work.
    await edit("# not saved");
    await expect(dot).toBeVisible();
    const asked: string[] = [];
    page.once("dialog", (d) => {
      asked.push(d.message());
      void d.dismiss();
    });
    await askForPath(page, another);
    await expect.poll(() => asked.length).toBe(1);
    await expect(page.getByTestId("model-title")).toContainText("simpler_bar.py");
    await expect(dot).toBeVisible();

    // File ▸ Save does the same as the key.
    await page.keyboard.press("Escape");
    await page.getByTestId("open-menu").click();
    await page.getByTestId("file-menu-save").click();
    await expect(dot).toHaveCount(0, { timeout: 30_000 });
    expect(readFileSync(model, "utf8")).toContain("# not saved");
  });
});
