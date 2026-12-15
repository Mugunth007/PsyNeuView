/**
 * The toolbar is a menu bar: PsyNeuView ▾ · ⚙ · File ▾ · Edit ▾ · View ▾ … Help ▾, with Tutorials ▾ when shown
 * (#712; the PsyNeuView app menu and Help's order, #729).
 *
 *  - each menu lists its rows in order, and its submenus theirs;
 *  - like an app's menu bar: once one menu is open, hovering another's button
 *    opens that one instead; with none open, hovering opens nothing;
 *  - the keyboard: Enter opens a menu on its first row, Up and Down move,
 *    Right opens a submenu (or moves to the next menu), Left closes it (or
 *    moves back), Escape closes the innermost;
 *  - ↩ ↪ are still one click, beside the menus, and so is Save when shown;
 *  - everything the toolbar had before is still reachable, now from a menu.
 */
import { mutatingTest as test, expect, showTutorialsButton, showSaveButton } from "./test-base";
import type { Locator, Page } from "@playwright/test";
import path from "path";
import { copyFileSync, mkdtempSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { fixturePath } from "./fixtures";

function scratchModel(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "pnv-712-"));
  const to = path.join(dir, "menu_bar_model.py");
  copyFileSync(fixturePath("two_mech_projection"), to);
  return to;
}

async function openFromPath(page: Page, model: string) {
  await page.getByTestId("open-menu").click();
  await page.getByTestId("open-menu-open-from-path").click();
  const prompt = page.locator('input[placeholder*="/path/to/model.py"]');
  await prompt.fill(model);
  await prompt.press("Enter");
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });
}

/** A menu's own rows, in order, as their words (not a submenu's rows). */
async function rowsOf(menu: Locator): Promise<string[]> {
  return menu.evaluate((panel) =>
    Array.from(panel.querySelectorAll<HTMLElement>('[role^="menuitem"], [data-testid="layout-menu-protected-permanently"]'))
      .filter((el) => el.closest('[role="menu"]') === panel)
      .map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim()),
  );
}

/** The words of a row, without its key on the right. */
const label = (row: string) => row.replace(/^✓/, "").replace(/\s*(⌘|Ctrl\+|⇧|Shift\+)\S*(\s+(⌘|Ctrl\+|⇧|Shift\+)\S*)*$/, "").replace(/\s*▸$/, "");

test.describe("the toolbar's menu bar (#712)", { tag: "@ci" }, () => {
  // The bar in full: Tutorials ▾ and Save are hidden by default (#772), which
  // simpler-bar.spec.ts covers.
  test.beforeEach(async ({ page }) => {
    await showTutorialsButton(page);
    await showSaveButton(page);
  });

  test("each menu lists its rows in order", async ({ page }) => {
    await page.goto("/");
    await openFromPath(page, scratchModel());

    // The row: PsyNeuView ▾, ⚙, File, Edit, View, Tutorials, then ↩ ↪ and Save, left to right.
    const order = ["app-menu-button", "settings-button", "open-menu", "edit-menu-button", "layout-menu-button", "walkthrough-menu", "undo-button", "redo-button", "toolbar-save"];
    const xs = await Promise.all(order.map(async (id) => (await page.getByTestId(id).boundingBox())!.x));
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    await expect(page.getByTestId("app-menu-button")).toHaveText(/^PsyNeuView ▾/);
    await expect(page.getByTestId("open-menu")).toHaveText(/^File/);
    await expect(page.getByTestId("edit-menu-button")).toHaveText(/^Edit/);
    await expect(page.getByTestId("layout-menu-button")).toHaveText(/^View/);
    await expect(page.getByTestId("walkthrough-menu")).toHaveText(/^Tutorials/);

    await page.getByTestId("open-menu").click();
    const file = page.getByTestId("open-menu-list");
    expect((await rowsOf(file)).map(label)).toEqual([
      "New Model…",
      "Open from path…",
      "Open",
      "Open Recent",
      "Import",
      "Save",
      "Save a copy as…",
      // Checkpoints (#722).
      "Save a version…",
      "Versions…",
      // The diary (#616).
      "Start diary session…",
      "Diary…",
      "Lock this model (view only)",
      "Pause watching for changes",
    ]);
    // Save shows its key on the right.
    await expect(page.getByTestId("file-menu-save")).toContainText(/⌘S|Ctrl\+S/i);

    await page.getByTestId("file-menu-import").click();
    expect((await rowsOf(page.getByTestId("file-menu-import-list"))).map(label)).toEqual([
      "Model or project…",
      "MDF…",
      "From GitHub repo…",
    ]);
    await page.getByTestId("file-menu-recent").hover();
    // The model just opened is the most recent.
    await expect(page.getByTestId("file-menu-recent-list").getByTestId("file-menu-recent-item").first()).toContainText("menu_bar_model.py");
    await page.getByTestId("file-menu-open").hover();
    await expect(page.getByTestId("open-menu-section-myModels")).toBeVisible();
    await expect(page.getByTestId("open-menu-section-library")).toBeVisible();

    await page.getByTestId("edit-menu-button").hover();
    expect((await rowsOf(page.getByTestId("edit-menu-list"))).map(label)).toEqual(["Undo", "Redo", "History…", "Add component…"]);

    await page.getByTestId("layout-menu-button").hover();
    const view = page.getByTestId("layout-menu-list");
    expect((await rowsOf(view)).map(label)).toEqual([
      "Graph canvas",
      "Code editor",
      "Inspector / tabs",
      "Components panel (open)",
      "Layouts",
      "Reset panel layout",
      "Fit the graph",
      "Actual size",
      "Tidy inputs and outputs",
      "Model diagnostics",
    ]);
    // The panels tick, with their keys on the right.
    await expect(page.getByTestId("layout-menu-panel-graph")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("layout-menu-panel-graph")).toContainText(/⌘1|Ctrl\+1/);
    await page.getByTestId("view-menu-layouts").hover();
    expect((await rowsOf(page.getByTestId("view-menu-layouts-list"))).map(label)).toEqual([
      "Graph only",
      "Code + Graph",
      "Graph + Inspector",
      "Everything",
    ]);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(view).toBeHidden();

    // The app menu and Help (#729), as the owner set them out. In a browser
    // Check for Updates… and Restart PsyNeuView are the Mac app's, so absent.
    await page.getByTestId("app-menu-button").click();
    const app = page.getByTestId("app-menu-list");
    expect((await rowsOf(app)).map(label)).toEqual([
      expect.stringMatching(/^About PsyNeuView/),
      "Settings…",
      "Tutorials",
      "Restart model engine",
    ]);
    // Tutorials between dividers (#772).
    await expect(app.locator('[role="separator"]')).toHaveCount(2);
    await page.getByTestId("help-menu-button").hover();
    const help = page.getByTestId("help-menu-list");
    expect((await rowsOf(help)).map(label)).toEqual([
      "Tutorials",
      "Keyboard Shortcuts",
      "View Logs",
      "Report a Problem…",
    ]);
    // A divider after Tutorials, which the arrow keys skip.
    await expect(help.locator('[role="separator"]')).toHaveCount(1);
    await page.getByTestId("help-menu-button").focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("help-menu-tutorials")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("help-menu-shortcuts")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(help).toBeHidden();
  });

  test("a recent model's tooltip says ~ for the home folder (#767)", async ({ page }) => {
    await page.addInitScript(() =>
      localStorage.setItem("psyneuview_recent_paths", JSON.stringify(["/Users/someone/PsyNeuView Projects/stroop/old_model.py"])),
    );
    await page.goto("/");
    await page.getByTestId("open-menu").click();
    await page.getByTestId("file-menu-recent").hover();
    const row = page.getByTestId("file-menu-recent-item");
    await expect(row).toContainText("old_model.py");
    await expect(row).toHaveAttribute("data-tip", "~/PsyNeuView Projects/stroop/old_model.py");
  });

  test("hovering moves between open menus, and Escape closes the innermost", async ({ page }) => {
    await page.goto("/");
    // Nothing open: hovering a menu's button opens nothing.
    await page.getByTestId("edit-menu-button").hover();
    await expect(page.getByTestId("edit-menu-list")).toHaveCount(0);

    await page.getByTestId("open-menu").click();
    await expect(page.getByTestId("open-menu-list")).toBeVisible();
    for (const [button, list] of [
      ["edit-menu-button", "edit-menu-list"],
      ["layout-menu-button", "layout-menu-list"],
      ["walkthrough-menu", "walkthrough-menu-list"],
      ["help-menu-button", "help-menu-list"],
      ["app-menu-button", "app-menu-list"],
      ["open-menu", "open-menu-list"],
    ] as const) {
      await page.getByTestId(button).hover();
      await expect(page.getByTestId(list)).toBeVisible();
      // Only one menu is ever open.
      await expect(page.locator('.app-toolbar [role="menu"]:not([data-submenu])')).toHaveCount(1);
    }

    // A submenu opens on hover, and closes when another row is hovered.
    await page.getByTestId("file-menu-import").hover();
    await expect(page.getByTestId("file-menu-import-list")).toBeVisible();
    await page.getByTestId("open-menu-new-model").hover();
    await expect(page.getByTestId("file-menu-import-list")).toBeHidden();

    // Escape: the submenu first, then its menu.
    await page.getByTestId("file-menu-import").hover();
    await expect(page.getByTestId("file-menu-import-list")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("file-menu-import-list")).toBeHidden();
    await expect(page.getByTestId("open-menu-list")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("open-menu-list")).toBeHidden();

    // A second click on the open menu's button closes it.
    await page.getByTestId("layout-menu-button").click();
    await expect(page.getByTestId("layout-menu-list")).toBeVisible();
    await page.getByTestId("layout-menu-button").click();
    await expect(page.getByTestId("layout-menu-list")).toBeHidden();
  });

  test("the arrow keys move within and between menus and in and out of submenus", async ({ page }) => {
    await page.goto("/");
    const file = page.getByTestId("open-menu");
    await file.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("open-menu-list")).toBeVisible();
    await expect(page.getByTestId("open-menu-new-model")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("open-menu-open-from-path")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("file-menu-open")).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(page.getByTestId("open-menu-open-from-path")).toBeFocused();

    // Into File ▸ Import and out again.
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("file-menu-import")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("file-menu-import-list")).toBeVisible();
    await expect(page.getByTestId("file-menu-import-model")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("file-menu-import-mdf")).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("file-menu-import-list")).toBeHidden();
    await expect(page.getByTestId("file-menu-import")).toBeFocused();

    // Right on a row with no submenu: the next menu along, on its first row.
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("file-menu-save")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("open-menu-list")).toBeHidden();
    await expect(page.getByTestId("edit-menu-list")).toBeVisible();
    await expect(page.getByTestId("edit-menu-undo")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("layout-menu-list")).toBeVisible();
    // Left goes back; from File to the PsyNeuView app menu (#729), then
    // round to Help.
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("edit-menu-list")).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("open-menu-list")).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("app-menu-list")).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("help-menu-list")).toBeVisible();

    // Escape closes it; Down on a button opens its menu too.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("help-menu-list")).toBeHidden();
    await page.getByTestId("layout-menu-button").focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("layout-menu-list")).toBeVisible();
    await expect(page.getByTestId("layout-menu-panel-graph")).toBeFocused();
    await page.keyboard.press("Escape");
  });

  test("↩ ↪ and Save stay one click, and every former toolbar control is reachable", async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto("/");
    const model = scratchModel();
    await openFromPath(page, model);

    // One click each, with no menu open.
    const save = page.getByTestId("toolbar-save");
    await expect(save).toBeDisabled();
    await page.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText("\n# an edit (#712)\n");
    await expect(save).toBeEnabled({ timeout: 30_000 });
    await expect(page.getByTestId("undo-button")).toBeEnabled({ timeout: 30_000 });
    await save.click();
    await expect(save).toBeDisabled({ timeout: 30_000 });
    await expect.poll(() => readFileSync(model, "utf8")).toContain("# an edit (#712)");
    await page.getByTestId("undo-button").click();
    await expect(page.locator(".cm-content")).not.toContainText("# an edit (#712)");
    await expect(page.getByTestId("redo-button")).toBeEnabled();
    await page.getByTestId("redo-button").click();
    await expect(page.locator(".cm-content")).toContainText("# an edit (#712)");

    // Edit ▸ Undo does what ↩ does.
    await page.getByTestId("edit-menu-button").click();
    await page.getByTestId("edit-menu-undo").click();
    await expect(page.locator(".cm-content")).not.toContainText("# an edit (#712)");
    await expect(page.getByTestId("edit-menu-list")).toBeHidden();

    // History… opens the History panel, under Edit.
    await page.getByTestId("edit-menu-button").click();
    await page.getByTestId("history-button").click();
    await expect(page.getByTestId("history-panel")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("history-panel")).toHaveCount(0);

    // Add component… opens the Components panel with its search ready.
    await page.getByTestId("edit-menu-button").click();
    await page.getByTestId("edit-menu-add-component").click();
    await expect(page.getByRole("textbox", { name: "Search components" }).first()).toBeFocused();

    // View ▸ Model diagnostics opens the diagnostics bar, and ticks.
    await expect(page.getByTestId("diagnostics-details")).toHaveCount(0);
    await page.getByTestId("layout-menu-button").click();
    await page.getByTestId("view-menu-diagnostics").click();
    await expect(page.getByTestId("diagnostics-details")).toBeVisible();
    await page.getByTestId("layout-menu-button").click();
    await expect(page.getByTestId("view-menu-diagnostics")).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");

    // File ▸ Pause watching for changes: the same switch as the watch status's.
    await page.getByTestId("open-menu").click();
    await page.getByTestId("file-menu-pause-watching").click();
    await expect(page.getByTestId("sync-indicator")).toContainText(/paused/i);
    await page.getByTestId("open-menu").click();
    await expect(page.getByTestId("file-menu-pause-watching")).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("file-menu-pause-watching").click();
    await expect(page.getByTestId("sync-indicator")).not.toContainText(/paused/i);

    // Every control the toolbar had, reached through its menu (path, row).
    const reachable: [string[], string][] = [
      [["open-menu"], "open-menu-new-model"],
      [["open-menu"], "open-menu-open-from-path"],
      [["open-menu", "file-menu-open"], "open-menu-section-myModels"],
      [["open-menu", "file-menu-recent"], "file-menu-recent-item"],
      [["open-menu", "file-menu-import"], "file-menu-import-model"],
      [["open-menu", "file-menu-import"], "file-menu-import-mdf"],
      [["open-menu", "file-menu-import"], "file-menu-import-github"],
      [["open-menu"], "file-menu-save"],
      [["open-menu"], "toolbar-save-copy"],
      [["open-menu"], "layout-menu-lock-model"],
      [["edit-menu-button"], "edit-menu-redo"],
      [["edit-menu-button"], "history-button"],
      [["layout-menu-button"], "layout-menu-panel-code"],
      [["layout-menu-button"], "layout-menu-panel-bottom"],
      [["layout-menu-button"], "layout-menu-panel-palette"],
      [["layout-menu-button", "view-menu-layouts"], "layout-menu-preset-code-graph"],
      [["layout-menu-button"], "layout-menu-reset-panels"],
      [["layout-menu-button"], "layout-menu-fit"],
      [["layout-menu-button"], "layout-menu-actual-size"],
      [["layout-menu-button"], "layout-menu-tidy-io-rows"],
      [["walkthrough-menu"], "walkthrough-menu-list"],
      [["help-menu-button"], "help-menu-list"],
      // #729: a browser's View Logs, and the app menu's About (with the
      // versions in its row), Settings… and Restart model engine.
      [["help-menu-button"], "help-menu-logs"],
      [["app-menu-button"], "app-menu-about-detail"],
      [["app-menu-button"], "app-menu-settings"],
      [["app-menu-button"], "app-menu-restart-engine"],
    ];
    for (const [route, row] of reachable) {
      for (const step of route) await page.getByTestId(step).click();
      await expect(page.getByTestId(row).first(), `${route.join(" ▸ ")} ▸ ${row}`).toBeVisible();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await expect(page.locator('.app-toolbar [role="menu"]')).toHaveCount(0);
    }
    // And the settings gear is where it was.
    await expect(page.getByTestId("settings-button")).toBeVisible();
  });
});
