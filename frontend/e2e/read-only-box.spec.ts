/**
 * The code editor's read-only box (#767).
 *
 * A yellow banner used to sit above the code all the time a read-only model
 * was open. Now the quiet line under the model's name says "read only", and
 * the box appears only when someone tries to change the text:
 *
 *  - for every reason a model can be read only, with that reason and the
 *    button that helps, and pressing the button does it;
 *  - for every way of editing: typing, Return, Backspace, Delete, paste, cut,
 *    text put in by the system (dictation), text dropped in;
 *  - never for moving about, selecting, copying, Find, Save, Undo or Tab, and
 *    never in a model that can be edited;
 *  - over the code, so no line moves, and never over the line being edited;
 *  - read out (a live region that is there beforehand), reached with Tab, and
 *    closed with × or Escape, back to the code.
 *
 * With PNV_READ_ONLY_BOX_SHOTS set to a folder, it saves a picture of each.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import type { Page } from "@playwright/test";
import { mutatingTest as test, expect } from "./test-base";
import { fixturePath } from "./fixtures";
import { checkoutTree, declareInstall, openModelFromPath } from "./pnl-install";
import { readOnlyBox, tryToType } from "./readOnlyBox";

const FIXTURE = readFileSync(fixturePath("two_mech_projection"), "utf8");
const content = (page: Page) => page.locator(".cm-content");
const line = (page: Page, n: number) => page.locator(".cm-line").nth(n);

function scratch(protection?: string): string {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "box767-")), "my_model.py");
  const lines = FIXTURE.split("\n");
  if (protection) lines.splice(2, 0, protection);
  writeFileSync(file, lines.join("\n"));
  return file;
}

async function locked(page: Page): Promise<string> {
  const model = scratch();
  const resp = await page.request.post("/api/model/edit-mode", { data: { file_path: model, mode: "viewOnly" } });
  expect(resp.ok()).toBe(true);
  return model;
}

async function shot(page: Page, name: string) {
  const dir = process.env.PNV_READ_ONLY_BOX_SHOTS;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await expect(page.getByTestId("notification")).toHaveCount(0, { timeout: 15_000 });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

/** Where every line of code on screen is, and how far the editor is scrolled. */
const places = (page: Page) =>
  page.locator(".cm-editor").first().evaluate((el) => [
    el.querySelector(".cm-scroller")!.scrollTop,
    ...Array.from(el.querySelectorAll(".cm-line")).map((l) => l.getBoundingClientRect().top),
  ]);

/** Opens the model, read only, with nothing over or above its code. */
async function openReadOnly(page: Page, model: string) {
  await openModelFromPath(page, model);
  await expect(page.getByTestId("model-title-read-only")).toContainText("read only");
  await expect(content(page)).toHaveAttribute("aria-readonly", "true");
  await expect(readOnlyBox(page)).toHaveCount(0);
}

interface Reason {
  name: string;
  reason: string;
  model: (page: Page) => Promise<string>;
  says: RegExp;
  button: string;
  /** What pressing the button did. */
  then: (page: Page) => Promise<void>;
}

const editable = async (page: Page) => {
  await expect(content(page)).not.toHaveAttribute("aria-readonly", "true");
  await expect(page.getByTestId("model-title-read-only")).toHaveCount(0);
  // Straight back to the code: the next key types.
  await expect(content(page)).toBeFocused();
  await page.keyboard.type("# now it types ");
  await expect(content(page)).toContainText("# now it types");
};
const saveCopy = async (page: Page) => {
  await expect(page.getByTestId("save-copy-dialog")).toBeVisible();
};
const managed = (kind: "github" | "pypi") => async (page: Page) => {
  const { root, model } = checkoutTree(`${kind}-767`);
  await declareInstall(page, kind, root);
  return model;
};

const REASONS: Reason[] = [
  {
    name: "a PsyNeuLink from PyPI", reason: "managed", model: managed("pypi"),
    says: /the PsyNeuLink that PsyNeuView installed from PyPI/, button: "Save a copy as…", then: saveCopy,
  },
  {
    name: "a PsyNeuLink from GitHub", reason: "managed", model: managed("github"),
    says: /the PsyNeuLink that PsyNeuView installed from GitHub/, button: "Save a copy as…", then: saveCopy,
  },
  {
    name: "edits to the checkout turned off", reason: "checkout",
    model: async (page) => {
      const { root, model } = checkoutTree("local-767");
      await declareInstall(page, "local", root);
      const resp = await page.request.post("/api/model/pnl-source/protect", { data: { file_path: model, protect: true } });
      expect(resp.ok()).toBe(true);
      return model;
    },
    says: /you turned off edits to that checkout/, button: "Allow edits to this checkout", then: editable,
  },
  {
    name: "locked by the user", reason: "lock", model: locked,
    says: /It is locked/, button: "Unlock this model", then: editable,
  },
  {
    name: "a protected file", reason: "protected", model: async () => scratch("# PsyNeuView: protected"),
    says: /"# PsyNeuView: protected" line/, button: "Unlock this model", then: editable,
  },
  {
    name: "a permanently protected file", reason: "permanent", model: async () => scratch("# PsyNeuView: protected permanently"),
    says: /can.t be unlocked here/, button: "Save a copy as…", then: saveCopy,
  },
];

test.describe("the code editor's read-only box (#767)", { tag: "@ci" }, () => {
  test.afterEach(async ({ page }) => {
    await declareInstall(page, null);
  });

  for (const r of REASONS) {
    test(`${r.name}: hidden until you type, then says why and offers what helps`, async ({ page }) => {
      test.setTimeout(180_000);
      const model = await r.model(page);
      const onDisk = readFileSync(model, "utf8");
      await openReadOnly(page, model);
      const name = `${r.reason}-${r.name.split(" ").pop()!.toLowerCase()}`;
      await shot(page, `${name}-1-before`);

      const announcement = page.getByTestId("read-only-announcement");
      await expect(announcement).toHaveRole("status");
      await expect(announcement).toBeEmpty();
      await line(page, 5).click();
      const before = await places(page);
      await tryToType(page);
      await expect(readOnlyBox(page)).toHaveAttribute("data-reason", r.reason);
      await expect(announcement).toContainText("This model is read only.");
      await expect(announcement).toContainText(r.says);
      expect(await places(page), "no line moved").toEqual(before);
      await shot(page, `${name}-2-after-typing`);
      expect(readFileSync(model, "utf8")).toBe(onDisk);
      await expect(page.getByTestId("unsaved-dot")).toHaveCount(0);
      // The quiet line goes on saying it.
      await expect(page.getByTestId("model-title-read-only")).toContainText("read only");

      await readOnlyBox(page).getByRole("button", { name: r.button, exact: true }).click();
      await expect(readOnlyBox(page)).toHaveCount(0);
      await r.then(page);
    });
  }

  test("every way of editing brings it up", async ({ page }) => {
    test.setTimeout(180_000);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    const model = await locked(page);
    await openReadOnly(page, model);
    const text = await content(page).innerText();
    const press = (key: string) => () => page.keyboard.press(key);
    const ways: [string, () => Promise<unknown>][] = [
      ["a letter", press("a")],
      ["a space", press("Space")],
      ["Return", press("Enter")],
      ["Backspace", press("Backspace")],
      ["a word deleted back", press(process.platform === "darwin" ? "Alt+Backspace" : "Control+Backspace")],
      ["Delete", press("Delete")],
      ["paste", press("ControlOrMeta+v")],
      ["cut", press("ControlOrMeta+x")],
      ["dictation", () => page.keyboard.insertText("said aloud")],
      ["text dropped in", () =>
        content(page).evaluate((el) => {
          const data = new DataTransfer();
          data.setData("text/plain", "dropped");
          const r = el.getBoundingClientRect();
          el.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 60 }));
        })],
    ];
    for (const [name, edit] of ways) {
      await test.step(name, async () => {
        // Some code selected, and on the clipboard.
        await line(page, 8).click();
        await page.keyboard.press("Home");
        await page.keyboard.press("Shift+End");
        await page.keyboard.press("ControlOrMeta+c");
        await expect(readOnlyBox(page)).toHaveCount(0);
        await edit();
        await expect(readOnlyBox(page), name).toBeVisible();
        expect(await content(page).innerText(), `${name} changed nothing`).toBe(text);
        await page.getByTestId("read-only-box-dismiss").click();
        await expect(readOnlyBox(page)).toHaveCount(0);
        await expect(content(page)).toBeFocused();
      });
    }
  });

  test("moving, selecting, copying, finding and the app's keys never do", async ({ page }) => {
    test.setTimeout(180_000);
    await openReadOnly(page, await locked(page));
    // Any box, even one that came and went.
    await page.evaluate(() => {
      (window as any).__boxes = 0;
      new MutationObserver(() => {
        if (document.querySelector('[data-testid="read-only-box"]')) (window as any).__boxes += 1;
      }).observe(document.body, { subtree: true, childList: true });
    });
    await line(page, 8).click();
    await line(page, 8).dblclick();
    for (const key of [
      "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageDown", "PageUp",
      "Shift+ArrowRight", "Shift+ArrowDown", "Shift+End", "Alt+ArrowRight", "ControlOrMeta+ArrowRight",
      "Shift", "Control", "Alt", "Meta", "CapsLock",
      "ControlOrMeta+a", "ControlOrMeta+c", "ControlOrMeta+s", "ControlOrMeta+z", "ControlOrMeta+Shift+z", "Escape",
    ]) {
      await page.keyboard.press(key);
    }
    await page.mouse.wheel(0, 200);

    // Find, its own field included.
    await line(page, 8).click();
    await page.keyboard.press("ControlOrMeta+f");
    const find = page.locator(".cm-search input[name=search]");
    await expect(find).toBeFocused();
    await page.keyboard.type("pnl");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");

    // Tab goes on to the next control, as in any read-only text.
    await line(page, 8).click();
    await page.keyboard.press("Tab");
    await expect(content(page)).not.toBeFocused();

    expect(await page.evaluate(() => (window as any).__boxes)).toBe(0);
  });

  test("it keeps off the line being edited, and the keyboard reaches and closes it", async ({ page }) => {
    test.setTimeout(180_000);
    await openReadOnly(page, await locked(page));
    const overlaps = async (n: number) => {
      const [box, at] = [(await readOnlyBox(page).boundingBox())!, (await line(page, n).boundingBox())!];
      return box.y < at.y + at.height && at.y < box.y + box.height;
    };
    // The first line: the box goes to the foot of the editor.
    await line(page, 0).click();
    await page.keyboard.type("x");
    await expect(readOnlyBox(page)).toBeVisible();
    await expect.poll(() => overlaps(0)).toBe(false);
    await shot(page, "first-line-box-at-the-foot");
    // Escape closes it, and the code still has the keys.
    await page.keyboard.press("Escape");
    await expect(readOnlyBox(page)).toHaveCount(0);
    await expect(content(page)).toBeFocused();

    // Further down: at the top.
    await line(page, 12).click();
    await page.keyboard.type("x");
    await expect.poll(() => overlaps(12)).toBe(false);
    const [box, body] = [(await readOnlyBox(page).boundingBox())!, (await page.locator(".pnv-editor-body").boundingBox())!];
    expect(Math.abs(box.y - body.y)).toBeLessThanOrEqual(1);

    // A narrower window makes the box taller: still not over that line.
    await page.setViewportSize({ width: 800, height: 900 });
    await expect.poll(() => overlaps(12)).toBe(false);

    // Tab goes from the code to its button, and the button works from there.
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("read-only-box-unlock")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(readOnlyBox(page)).toHaveCount(0);
    await expect(content(page)).not.toHaveAttribute("aria-readonly", "true");

    // A model that can be edited never shows it.
    await expect(content(page)).toBeFocused();
    await page.keyboard.type("y");
    await expect(readOnlyBox(page)).toHaveCount(0);
  });
});
