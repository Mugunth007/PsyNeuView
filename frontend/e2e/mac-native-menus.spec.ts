/**
 * The Mac app's native File, Edit, View and Tutorials menus
 * (PsyNeuView-MacApp#110): each item runs the same command as the page's own
 * row, and the page tells the app how each one looks.
 *
 *  - every command the app can send, and what it does in the page;
 *  - Undo and Redo: the model's outside a text field and in the code editor;
 *    inside a text field the page declines, so the app has the field undo its
 *    own typing;
 *  - the state the app draws: enabled, ticked, the keys as bound in Settings,
 *    the recent models and the walkthroughs; nothing of the page's behind a
 *    modal dialog;
 *  - the diary's rows: Start or Stop, whichever applies, and Diary…;
 *  - New Model never drops unsaved edits without asking, from either menu;
 *  - an app from before this is asked once and left alone.
 *
 * The app's bridge is stubbed, as in mac-react-parity.spec.ts; `send` runs the
 * same script the app does (SettingsBridge.pageCommandScript). The native half
 * is tested in PsyNeuView-MacApp (PageMenuTests).
 */
import { mutatingTest as test, expect, canvasNode, openTutorials, closeTutorials } from "./test-base";
import type { Page } from "@playwright/test";
import path from "path";
import { copyFileSync, mkdtempSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { fixturePath } from "./fixtures";

function scratchModel(name = "native_menu_model.py"): string {
  const to = path.join(mkdtempSync(path.join(tmpdir(), "pnv-mac110-")), name);
  copyFileSync(fixturePath("two_mech_projection"), to);
  return to;
}

/** The app's bridges: settings (with or without `menuState`) and the file panel, which picks `picks`. */
async function stubMacApp(page: Page, { picks = null as string | null, older = false, developerMode = false } = {}) {
  await page.addInitScript(
    ({ picks, older, developerMode }) => {
      const w = window as any;
      w.__states = [];
      w.__menuStatePosts = 0;
      w.__picks = picks;
      const settings = {
        install: { running: "PsyNeuView 0.6.28, included with this app", choice: "bundled", checkoutPath: null, includedVersion: "0.6.28", recentCheckouts: [] },
        autoRestart: false, launchAtLogin: false, developerMode, appUpdate: { available: false }, autoInstallOffer: false, justUpdated: null,
      };
      w.webkit = { messageHandlers: {
        pnvSettings: { postMessage: async (body: any) => {
          if (body.op === "menuState") {
            w.__menuStatePosts += 1;
            if (older) throw new Error("pnvSettings: unknown op 'menuState'");
            w.__states.push(body.state);
            return { ok: true };
          }
          return JSON.parse(JSON.stringify(settings));
        } },
        pnvFile: { postMessage: async () => ({ path: w.__picks }) },
      } };
    },
    { picks, older, developerMode },
  );
}

/** What the app evaluates for a menu item; true when the page took it. */
const send = (page: Page, command: string, which?: string) =>
  page.evaluate(
    ([name, which]) => {
      const w = window as any;
      (w.__pnvMenuRequests ??= {})[name!] = which ?? true;
      window.dispatchEvent(new CustomEvent(name!));
      return !!(w.__pnvMenuHandles || {})[name!] && !(w.__pnvMenuDeclined || {})[name!];
    },
    [`pnv:menu-${command}`, which] as const,
  );

const state = (page: Page) => page.evaluate(() => (window as any).__states.at(-1) ?? null);
const item = (page: Page, command: string) =>
  state(page).then((s) => s?.items[`pnv:menu-${command}`] ?? null);
/** Waits until the app would draw `command` this way. */
const shows = (page: Page, command: string, want: Record<string, unknown>) =>
  expect.poll(() => item(page, command), { message: `native item ${command}`, timeout: 20_000 }).toMatchObject(want);

const editor = (page: Page) => page.locator(".cm-content").first();
const code = (page: Page) => editor(page).innerText();

async function start(page: Page, model?: string) {
  await page.goto("/");
  await expect(page.getByTestId("app-toolbar")).toBeVisible({ timeout: 30_000 });
  if (!model) return;
  // File ▸ Open from Path…: the app's own panel picks the file.
  expect(await send(page, "open-from-path")).toBe(true);
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });
}

async function typeInCode(page: Page, text: string) {
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(`\n${text}`);
  await shows(page, "save", { enabled: true });
}

test.describe("the Mac app's native menus (PsyNeuView-MacApp#110)", { tag: "@ci" }, () => {
  test("with no model open: what can't run is greyed out, the rest can", async ({ page }) => {
    await stubMacApp(page);
    await start(page);
    for (const c of ["new-model", "open-from-path", "open-catalogs", "diary-start", "diary", "import-model", "import-mdf", "import-github", "add-component", "history", "apply-layout", "reset-panels"]) {
      await shows(page, c, { enabled: true });
    }
    for (const c of ["save", "save-copy", "save-version", "versions", "lock-model", "pause-watching", "undo", "redo", "diagnostics", "tidy-io-rows", "open-recent", "stop-walkthrough"]) {
      await shows(page, c, { enabled: false });
    }
    // Not offered at all: nothing to reset, not in developer mode.
    expect(await item(page, "reset-model")).toBeNull();
    expect(await item(page, "developer-tests")).toBeNull();
    expect(await item(page, "diary-stop")).toBeNull();
    const s = await state(page);
    expect(s.recent).toEqual([]);
    expect(s.unsaved).toBeNull();
    // A greyed-out item chosen anyway (a menu drawn a moment ago) does nothing.
    expect(await send(page, "save-copy")).toBe(true);
    await expect(page.getByTestId("save-copy-dialog")).toHaveCount(0);
  });

  test("File: each item does what the page's row does", async ({ page }) => {
    const model = scratchModel();
    await stubMacApp(page, { picks: model, developerMode: true });
    await start(page, model);
    await expect(page.getByTestId("model-name")).toContainText("native_menu_model");

    // Save: greyed until there is something to save, then writes the file.
    await shows(page, "save", { enabled: false, keys: "Mod+s" });
    await typeInCode(page, "# typed for Save");
    expect((await state(page)).unsaved).toBe("native_menu_model.py");
    await send(page, "save");
    await expect.poll(() => readFileSync(model, "utf8")).toContain("# typed for Save");
    await shows(page, "save", { enabled: false });
    expect((await state(page)).unsaved).toBeNull();

    // Save a copy as…, and behind its dialog none of the page's commands run.
    await send(page, "save-copy");
    await expect(page.getByTestId("save-copy-dialog")).toBeVisible();
    await shows(page, "new-model", { enabled: false });
    await send(page, "import-github");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("save-copy-dialog")).toHaveCount(0);
    await shows(page, "new-model", { enabled: true });
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // The dialogs the rest open, each closed with Escape.
    for (const [command, name] of [
      ["save-version", /version/i],
      ["versions", /versions/i],
      ["import-github", /github/i],
      ["developer-tests", /PsyNeuLink test/i],
      ["new-model", /new model/i],
    ] as const) {
      await shows(page, command, { enabled: true });
      await send(page, command);
      await expect(page.getByRole("dialog", { name }), command).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog"), command).toHaveCount(0);
    }

    // Import ▸: the same file choosers as the page's rows.
    for (const command of ["import-model", "import-mdf"]) {
      const chooser = page.waitForEvent("filechooser");
      await send(page, command);
      await chooser;
    }

    // Open from a Catalog…: the page's File ▸ Open, unfolded.
    await send(page, "open-catalogs");
    await expect(page.getByTestId("file-menu-open-list")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("open-menu-list")).toHaveCount(0);

    // Lock and unlock: the item's words follow the model.
    await shows(page, "lock-model", { enabled: true, title: "Lock This Model (View Only)" });
    await send(page, "lock-model");
    await shows(page, "lock-model", { title: "Unlock This Model" });
    await send(page, "lock-model");
    await shows(page, "lock-model", { title: "Lock This Model (View Only)" });

    // Pause watching: ticked while paused.
    await shows(page, "pause-watching", { enabled: true, checked: false });
    await send(page, "pause-watching");
    await shows(page, "pause-watching", { checked: true });
    await send(page, "pause-watching");
    await shows(page, "pause-watching", { checked: false });

    // Open Recent ▸: newest first, and choosing one opens it.
    const second = scratchModel("second_model.py");
    await page.evaluate((p) => ((window as any).__picks = p), second);
    await send(page, "open-from-path");
    await expect(page.getByTestId("model-name")).toContainText("second_model");
    await expect.poll(async () => (await state(page)).recent.map((r: any) => r.title)).toEqual(["second_model.py", "native_menu_model.py"]);
    const older = (await state(page)).recent[1];
    expect(older.which).toBe(model);
    await send(page, "open-recent", older.which);
    await expect(page.getByTestId("model-name")).toContainText("native_menu_model");
    // Only a path on the list opens.
    await send(page, "open-recent", "/etc/hosts");
    await expect(page.getByTestId("model-name")).toContainText("native_menu_model");
  });

  test("New Model asks before it drops unsaved edits", async ({ page }) => {
    const model = scratchModel();
    await stubMacApp(page, { picks: model });
    await start(page, model);
    await typeInCode(page, "# not saved yet");
    const asked: string[] = [];
    page.on("dialog", (d) => {
      asked.push(d.message());
      void d.dismiss();
    });
    const kept = async () => {
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByTestId("unsaved-dot")).toBeVisible();
      expect(await code(page)).toContain("# not saved yet");
    };
    await send(page, "new-model");
    await expect.poll(() => asked).toEqual([expect.stringContaining("unsaved changes")]);
    await kept();
    // The page's own row asks the same.
    await page.getByTestId("open-menu").click();
    await page.getByTestId("open-menu-new-model").click();
    await expect.poll(() => asked.length).toBe(2);
    expect(asked[1]).toBe(asked[0]);
    await kept();
  });

  test("the diary: Start until a session records, then Stop, and Diary… opens it", async ({ page }) => {
    await page.request.post("/api/diary/stop");
    await stubMacApp(page);
    await start(page);
    try {
      await shows(page, "diary-start", { enabled: true });
      await send(page, "diary-start");
      const dialog = page.getByTestId("start-diary-dialog");
      await expect(dialog).toBeVisible();
      await expect(page.getByTestId("diary-pill"), "nothing records before Start").toHaveCount(0);
      await page.getByTestId("start-diary-start").click();
      await expect(page.getByTestId("diary-pill")).toBeVisible();
      await shows(page, "diary-stop", { enabled: true });
      expect(await item(page, "diary-start")).toBeNull();
      // Start chosen from a menu drawn a moment ago does nothing.
      await send(page, "diary-start");
      await expect(dialog).toHaveCount(0);

      await send(page, "diary");
      await expect(page.getByTestId("diary-panel")).toBeVisible();
      await shows(page, "diary-stop", { enabled: false });
      await page.getByTestId("diary-panel-close").click();

      await shows(page, "diary-stop", { enabled: true });
      await send(page, "diary-stop");
      await expect(page.getByTestId("diary-pill")).toHaveCount(0);
      await expect(page.getByTestId("diary-panel-state")).toHaveText("Stopped");
      await page.getByTestId("diary-panel-close").click();
      await shows(page, "diary-start", { enabled: true });
      expect(await item(page, "diary-stop")).toBeNull();
    } finally {
      await page.request.post("/api/diary/stop");
    }
  });

  test("Undo and Redo: the model's outside a text field, the field's own inside one", async ({ page }) => {
    const model = scratchModel();
    await stubMacApp(page, { picks: model });
    await start(page, model);
    await typeInCode(page, "# typed to undo");
    await shows(page, "undo", { enabled: true, keys: "Mod+z" });

    // In the code editor: PsyNeuView's Undo, as the key there, which covers the code.
    expect((await state(page)).textField).toBe(false);
    expect(await send(page, "undo")).toBe(true);
    await expect.poll(() => code(page)).not.toContain("# typed to undo");
    await shows(page, "redo", { enabled: true, keys: "Mod+Shift+z" });
    expect(await send(page, "redo")).toBe(true);
    await expect.poll(() => code(page)).toContain("# typed to undo");

    // In a text field: the page declines, and neither the model nor the field changes here.
    const search = page.locator('input[aria-label="Search components"]');
    await search.click();
    await search.fill("transfer");
    await expect.poll(async () => (await state(page)).textField).toBe(true);
    expect(await send(page, "undo")).toBe(false);
    expect(await send(page, "redo")).toBe(false);
    expect(await code(page)).toContain("# typed to undo");
    await expect(search).toHaveValue("transfer");
    // Out of it again, on the graph: the model's.
    await search.fill("");
    await page.locator(".react-flow__pane").click({ position: { x: 5, y: 5 } });
    await search.blur();
    await expect.poll(async () => (await state(page)).textField).toBe(false);
    expect(await send(page, "undo")).toBe(true);
    await expect.poll(() => code(page)).not.toContain("# typed to undo");
  });

  test("a text field's undo never runs on into the code", async ({ page }) => {
    const model = scratchModel();
    await stubMacApp(page, { picks: model });
    await start(page, model);
    await typeInCode(page, "# typed in the code");
    await page.locator('input[aria-label="Search components"]').click();
    // The web view has one list of typing for the whole page: with none left
    // in the field, its next step is the code's, sent to the editor like this.
    await editor(page).evaluate((el) => {
      for (let i = 0; i < 3; i++)
        el.dispatchEvent(new InputEvent("beforeinput", { inputType: "historyUndo", bubbles: true, cancelable: true }));
    });
    expect(await code(page)).toContain("# typed in the code");
  });

  test("Edit ▸ History… and Add Component…", async ({ page }) => {
    const model = scratchModel();
    await stubMacApp(page, { picks: model });
    await start(page, model);
    await send(page, "history");
    await expect(page.getByRole("dialog", { name: /history/i })).toBeVisible();
    // History isn't modal: the page beside it stays usable, so its commands do too.
    await shows(page, "save-copy", { enabled: true });
    await page.keyboard.press("Escape");
    await send(page, "add-component");
    await expect(page.locator('input[aria-label="Search components"]')).toBeFocused();
  });

  test("View: the panels tick, and each item does what the page's row does", async ({ page }) => {
    const model = scratchModel();
    await stubMacApp(page, { picks: model });
    await start(page, model);

    for (const [command, key] of [["toggle-code", "Mod+2"], ["toggle-bottom", "Mod+3"], ["toggle-palette", "Mod+4"]]) {
      const was = (await item(page, command)).checked as boolean;
      await send(page, command);
      await shows(page, command, { enabled: true, checked: !was, keys: key });
      await send(page, command);
      await shows(page, command, { checked: was });
    }
    // Fit and Actual Size belong to the graph: greyed while it is hidden.
    await shows(page, "fit-graph", { enabled: true, keys: "Mod+9" });
    await send(page, "toggle-graph");
    await shows(page, "toggle-graph", { checked: false, keys: "Mod+1" });
    await shows(page, "fit-graph", { enabled: false });
    await shows(page, "actual-size", { enabled: false });
    await send(page, "toggle-graph");
    await shows(page, "fit-graph", { enabled: true });

    const zoom = () =>
      page.locator(".react-flow__viewport").evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
    await send(page, "actual-size");
    await expect.poll(zoom).toBeCloseTo(1, 2);
    await page.locator(".react-flow__pane").hover({ position: { x: 20, y: 20 } });
    await send(page, "apply-layout", "graph");
    await shows(page, "toggle-code", { checked: false });
    await send(page, "fit-graph");
    await expect.poll(zoom).not.toBeCloseTo(1, 2);

    await send(page, "apply-layout", "everything");
    for (const c of ["toggle-graph", "toggle-code", "toggle-bottom"]) await shows(page, c, { checked: true });
    await send(page, "reset-panels");
    await shows(page, "toggle-code", { checked: false });

    await shows(page, "diagnostics", { enabled: true, checked: false });
    await send(page, "diagnostics");
    await shows(page, "diagnostics", { checked: true });
  });

  test("Tidy Inputs and Outputs: offered once a layout breaks the rule, and puts it right", async ({ page }) => {
    const model = scratchModel();
    await stubMacApp(page, { picks: model });
    await start(page, model);
    await shows(page, "tidy-io-rows", { enabled: false });
    await page.getByRole("button", { name: /^Layout: Auto$/ }).click();
    await expect(page.getByRole("button", { name: /^Layout: Custom$/ })).toBeVisible();
    // The input, dragged above the output.
    const middle = async (name: string) => {
      const b = (await canvasNode(page, name).boundingBox())!;
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    const [input, output] = [await middle("sender_mech"), await middle("receiver_mech")];
    expect(input.y).toBeGreaterThan(output.y);
    await page.mouse.move(input.x, input.y);
    await page.mouse.down();
    await page.mouse.move(input.x + 60, input.y - 40, { steps: 6 });
    await page.mouse.move(input.x + 150, output.y - 60, { steps: 8 });
    await page.mouse.up();
    await shows(page, "tidy-io-rows", { enabled: true });
    await send(page, "tidy-io-rows");
    await expect
      .poll(async () => (await middle("sender_mech")).y - (await middle("receiver_mech")).y, { timeout: 15_000 })
      .toBeGreaterThan(0);
    await shows(page, "tidy-io-rows", { enabled: false });
  });

  test("Tidy Inputs and Outputs follows every drag, not only the first (#767)", async ({ page }) => {
    const model = scratchModel();
    await stubMacApp(page, { picks: model });
    await start(page, model);
    await page.getByRole("button", { name: /^Layout: Auto$/ }).click();
    await expect(page.getByRole("button", { name: /^Layout: Custom$/ })).toBeVisible();
    const middle = async (name: string) => {
      const b = (await canvasNode(page, name).boundingBox())!;
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    const drag = async (dx: number, toY: number) => {
      const from = await middle("sender_mech");
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + dx / 2, (from.y + toY) / 2, { steps: 6 });
      await page.mouse.move(from.x + dx, toY, { steps: 8 });
      await page.mouse.up();
    };
    const low = (await middle("sender_mech")).y;
    const high = (await middle("receiver_mech")).y - 60;
    // Above the output and back again, twice: none of these is a step of its
    // own in History, which is what the item used to go by.
    for (let i = 0; i < 2; i++) {
      await drag(150, high);
      await shows(page, "tidy-io-rows", { enabled: true });
      await drag(-150, low);
      await shows(page, "tidy-io-rows", { enabled: false });
    }
  });

  test("Reset This Demo Model: offered once the demo is changed, and puts it back", async ({ page }) => {
    await stubMacApp(page);
    await start(page);
    await send(page, "open-catalogs");
    await page.getByTestId("file-menu-open-list").getByText("Simple Stroop", { exact: true }).click();
    await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });
    expect(await item(page, "reset-model")).toBeNull();
    await typeInCode(page, "# a change to the demo");
    await shows(page, "reset-model", { enabled: true, title: "Reset This Demo Model" });
    page.on("dialog", (d) => void d.accept());
    await send(page, "reset-model");
    await expect.poll(() => code(page), { timeout: 30_000 }).not.toContain("# a change to the demo");
    await expect.poll(() => item(page, "reset-model")).toBeNull();
  });

  test("Tutorials: the walkthroughs under their headings, the running one ticked", async ({ page }) => {
    await stubMacApp(page);
    await start(page);
    await openTutorials(page);
    const inPage = await page
      .getByTestId("walkthrough-menu-list")
      .locator('[data-testid^="walkthrough-group-"]')
      .evaluateAll((groups) => groups.map((g) => g.querySelector('[data-testid^="tutorials-section-"] span:not([aria-hidden])')!.textContent));
    await closeTutorials(page);
    const groups = (await state(page)).tutorials;
    expect(groups.map((g: any) => g.title)).toEqual(inPage);
    const first = groups[0].entries[0];
    expect(first.title).toMatch(/^1\. /);
    await shows(page, "stop-walkthrough", { enabled: false });

    await send(page, "start-walkthrough", first.which);
    await expect(page.getByTestId("tour-bar")).toBeVisible({ timeout: 30_000 });
    await shows(page, "stop-walkthrough", { enabled: true });
    await expect.poll(async () => (await state(page)).tutorials[0].entries[0].checked).toBe(true);
    await send(page, "stop-walkthrough");
    await expect(page.getByTestId("tour-bar")).toHaveCount(0);
    await expect.poll(async () => (await state(page)).tutorials[0].entries[0].checked).toBe(false);
  });

  test("the app's own Tutorials menu follows Show Tutorials menu, off by default (#772)", async ({ page }) => {
    await stubMacApp(page);
    await start(page);
    await expect.poll(async () => (await state(page)).showTutorialsMenu).toBe(false);
    // The walkthroughs are sent either way: the app lists them in its Help and PsyNeuView menus.
    expect((await state(page)).tutorials.length).toBeGreaterThan(0);
    await page.getByTestId("settings-button").click();
    await page.getByTestId("settings-section-appearance").click();
    await page.getByTestId("setting-tutorials-menu").check();
    await expect.poll(async () => (await state(page)).showTutorialsMenu).toBe(true);
    await page.getByTestId("setting-tutorials-menu").uncheck();
    await expect.poll(async () => (await state(page)).showTutorialsMenu).toBe(false);
  });

  test("a key changed in Settings shows on the native item at once", async ({ page }) => {
    await stubMacApp(page);
    await start(page);
    await shows(page, "save", { keys: "Mod+s" });
    await page.evaluate(async () => {
      localStorage.setItem("psyneuview.shortcutOverrides.v1", JSON.stringify({ "model.save": "Mod+Shift+k" }));
      window.dispatchEvent(new CustomEvent("psyneuview:shortcut-overrides-changed"));
    });
    await shows(page, "save", { keys: "Mod+Shift+k" });
  });

  test("an app from before this is asked once, and the page is unchanged", async ({ page }) => {
    const model = scratchModel();
    await stubMacApp(page, { picks: model, older: true });
    await start(page, model);
    await editor(page).click();
    await page.keyboard.type("# x");
    await expect(page.getByTestId("unsaved-dot")).toBeVisible();
    expect(await page.evaluate(() => (window as any).__menuStatePosts)).toBe(1);
  });
});
