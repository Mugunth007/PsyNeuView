/**
 * The model title area, as it is by default (#599).
 *
 * The toolbar says which model is open in two lines: its name, and quiet gray
 * words under it (the file, where it comes from, and "read only" when it is).
 * No tags. Everything else is in the model card a click on the name opens,
 * which starts with whether you can edit the model and, if not, why, with the
 * button that helps. What needs the person stays on the bar: unsaved changes,
 * autosave that isn't saving, and editing your own PsyNeuLink checkout.
 *
 * Each kind of model is opened here, every action the tags had is done from
 * the card, and Settings ▸ Appearance ▸ Toolbar ▸ Show tags beside the model
 * name brings the tags back. The tags themselves are tested, turned on, in the
 * specs they always had (model-lock, protection-line, lock-in-checkout,
 * own-checkout-editable, read-only-badge-note, model-format-card, autosave,
 * toolbar-title-room).
 *
 * The last test is not a test: with PNV_TITLE_AREA_SHOTS set to a folder it
 * saves the toolbar for each kind of model at 760, 900 and 1440 px, and the
 * model card, for the owner to look at.
 */
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import type { Page } from "@playwright/test";
import { mutatingTest as test, expect } from "./test-base";
import { fixturePath } from "./fixtures";
import { checkoutTree, declareInstall, openModelFromPath } from "./pnl-install";

const FIXTURE = readFileSync(fixturePath("two_mech_projection"), "utf8");
/** The same model as an ordinary Python script: no standard-format header. */
const SCRIPT = FIXTURE.replace("# PsyNeuLink Model File\n", "# a script of mine\n");
const TAGS = ["format-badge", "edit-mode-badge", "pnl-source-badge"];

const title = (page: Page) => page.getByTestId("model-title");
const line = (page: Page) => page.getByTestId("model-title-line");
const card = (page: Page) => page.getByTestId("model-card");
const edit = (page: Page) => page.getByTestId("model-card-edit");

function scratch(text: string, name = "my_model.py"): string {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "title599-")), name);
  writeFileSync(file, text);
  return file;
}

function withLine(protection: string): string {
  const lines = FIXTURE.split("\n");
  lines.splice(2, 0, protection);
  return lines.join("\n");
}

/** Opens the model and waits until the rules about editing it have been answered. */
async function open(page: Page, model: string) {
  const answered = [
    page.waitForResponse((r) => r.url().includes("/api/model/pnl-source") && r.ok(), { timeout: 60_000 }),
    page.waitForResponse((r) => r.url().includes("/api/model/edit-mode") && r.ok(), { timeout: 60_000 }),
  ];
  await openModelFromPath(page, model);
  await Promise.all(answered);
}

async function openReference(page: Page, name: string) {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto("/");
  await page.getByTestId("open-menu").click();
  await page.getByTestId("file-menu-open").click();
  await page.getByTestId("open-menu-list").locator(`[data-catalog-label="${name}"]`).click();
  await expect(page.getByTestId("model-title-label")).toHaveText(name, { timeout: 90_000 });
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 90_000 });
}

async function lock(page: Page, mode: "viewOnly" | "editable", model: string) {
  expect((await page.request.post("/api/model/edit-mode", { data: { file_path: model, mode } })).ok()).toBe(true);
}

async function bundleOf(page: Page, model: string): Promise<string> {
  const resp = await page.request.post("/api/model/export-project", { data: { file_path: model } });
  expect(resp.ok(), await resp.text()).toBe(true);
  const file = path.join(path.dirname(model), "my_project.pnlproject");
  writeFileSync(file, await resp.body());
  return file;
}

async function setAutosave(page: Page, setting: { enabled?: boolean; seconds?: number }) {
  expect((await page.request.post("/api/settings/autosave", { data: setting })).ok()).toBe(true);
}

async function type(page: Page, text: string) {
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
}

async function noTags(page: Page) {
  for (const id of TAGS) await expect(page.getByTestId(id), id).toHaveCount(0);
  await expect(page.getByTestId("app-toolbar").getByText("BUNDLE", { exact: true })).toHaveCount(0);
}

const REFERENCE = "Conflict Monitoring — Stroop (Botvinick et al. 2001)";

interface Kind {
  name: string;
  open: (page: Page) => Promise<void>;
  /** The line under the name, spaces collapsed. */
  line: RegExp;
  readOnly: boolean;
  /** The card's answer to "Can you edit?", and its reason. */
  answer: RegExp;
  /** The buttons in the "Can you edit?" row. */
  actions: string[];
  format: "Standard format" | "Python script";
  convert: boolean;
}

const KINDS: Kind[] = [
  {
    name: "own file",
    open: (page) => open(page, scratch(FIXTURE)),
    line: /^\S*\/title599-\w+$/,
    readOnly: false,
    answer: /^Yes\.$/,
    actions: [],
    format: "Standard format",
    convert: false,
  },
  {
    name: "own file in script format",
    open: (page) => open(page, scratch(SCRIPT)),
    line: /^\S*\/title599-\w+$/,
    readOnly: false,
    answer: /^Yes\.$/,
    actions: [],
    format: "Python script",
    convert: true,
  },
  {
    name: "Reference Model",
    open: (page) => openReference(page, REFERENCE),
    line: /^Botvinick_conflict_monitoring_model\.py · Reference Model$/,
    readOnly: false,
    answer: /^Yes\.This is your own copy; the original stays as it was\.$/,
    actions: [],
    format: "Python script",
    convert: true,
  },
  {
    name: "Library model from GitHub",
    open: async (page) => {
      const { root, model } = checkoutTree("github-599");
      writeFileSync(model, SCRIPT);
      await declareInstall(page, "github", root);
      await open(page, model);
    },
    line: /^Standin_Library_Model\.py · PsyNeuLink Library · read only$/,
    readOnly: true,
    answer: /^No, this model is read only\..*installed from GitHub.*save your own copy/,
    actions: ["Save a copy as…"],
    format: "Python script",
    convert: false,
  },
  {
    name: "Library model from PyPI",
    open: async (page) => {
      const { root, model } = checkoutTree("pypi-599");
      await declareInstall(page, "pypi", root);
      await open(page, model);
    },
    line: /^Standin_Library_Model\.py · PsyNeuLink Library · read only$/,
    readOnly: true,
    answer: /^No, this model is read only\..*installed from PyPI/,
    actions: ["Save a copy as…"],
    format: "Standard format",
    convert: false,
  },
  {
    name: "own PsyNeuLink checkout",
    open: async (page) => {
      const { root, model } = checkoutTree("local-599");
      await declareInstall(page, "local", root);
      await open(page, model);
    },
    line: /^Standin_Library_Model\.py · PsyNeuLink Library$/,
    readOnly: false,
    answer: /^Yes, and saving changes PsyNeuLink itself\..*your PsyNeuLink checkout at/,
    actions: ["Turn off edits to this checkout"],
    format: "Standard format",
    convert: false,
  },
  {
    name: "locked model",
    open: async (page) => {
      const model = scratch(SCRIPT);
      await lock(page, "viewOnly", model);
      await open(page, model);
    },
    line: /^\S*\/title599-\w+ · read only$/,
    readOnly: true,
    answer: /^No, this model is read only\.It is locked:.*Moving nodes is still fine\./,
    actions: ["Unlock this model"],
    format: "Python script",
    convert: false,
  },
  {
    name: "file with a protected line",
    open: (page) => open(page, scratch(withLine("# PsyNeuView: protected"))),
    line: /^\S*\/title599-\w+ · read only$/,
    readOnly: true,
    answer: /^No, this model is read only\..*"# PsyNeuView: protected" line.*opens locked/,
    actions: ["Unlock this model"],
    format: "Standard format",
    convert: false,
  },
  {
    name: "file with a protected permanently line",
    open: (page) => open(page, scratch(withLine("# PsyNeuView: protected permanently"))),
    line: /^\S*\/title599-\w+ · read only$/,
    readOnly: true,
    answer: /^No, this model is read only\..*can.t be unlocked here\. Save a copy/,
    actions: ["Save a copy as…"],
    format: "Standard format",
    convert: false,
  },
  {
    name: "project bundle",
    open: async (page) => open(page, await bundleOf(page, scratch(FIXTURE))),
    // The bundle, never the hidden folder it is unpacked to.
    line: /^my_project\.pnlproject · project bundle$/,
    readOnly: false,
    answer: /^Yes\.Save puts your changes back into the project bundle\.$/,
    actions: [],
    format: "Standard format",
    convert: false,
  },
];

test.describe("the model title area (#599)", { tag: "@ci" }, () => {
  test.afterEach(async ({ page }) => {
    await declareInstall(page, null);
    await setAutosave(page, { enabled: false, seconds: 10 });
  });

  for (const kind of KINDS) {
    test(`${kind.name}: one quiet line, and the card says whether you can edit it`, async ({ page }) => {
      test.setTimeout(240_000);
      await kind.open(page);

      // The bar: the name, the quiet line, no tags.
      await expect(line(page)).toHaveText(kind.line);
      await noTags(page);
      const spoken = (await title(page).getAttribute("aria-label"))!;
      if (kind.readOnly) {
        await expect(page.getByTestId("model-title-read-only")).toBeVisible();
        expect(spoken).toContain(", read only");
      } else {
        await expect(page.getByTestId("model-title-read-only")).toHaveCount(0);
        expect(spoken).not.toContain("read only");
      }
      // Editing PsyNeuLink itself is said on the bar, and only then.
      await expect(page.getByTestId("editing-psyneulink-mark")).toHaveCount(kind.name === "own PsyNeuLink checkout" ? 1 : 0);

      // The card: whether you can edit comes first.
      await title(page).click();
      await expect(card(page)).toBeVisible();
      const first = card(page).locator('[data-testid^="model-card-"]').first();
      await expect(first).toHaveAttribute("data-testid", "model-card-edit");
      await expect(edit(page)).toHaveText(new RegExp(`^Can you edit\\?${kind.answer.source.replace(/^\^/, "")}`, "s"));
      expect(await edit(page).getByRole("button").allTextContents()).toEqual(kind.actions);
      await expect(page.getByTestId("model-card-format")).toContainText(kind.format);
      await expect(page.getByTestId("model-card-convert")).toHaveCount(kind.convert ? 1 : 0);
      if (kind.format === "Python script" && !kind.convert) {
        await expect(page.getByTestId("model-card-format")).toContainText("read only, so it can't be converted");
      }
      await expect(page.getByTestId("model-card-autosave")).toContainText("Off");
      if (kind.name === "project bundle") {
        await expect(page.getByTestId("model-card-path")).toContainText("my_project.pnlproject");
      }
      // Every button in the card is big enough to press.
      for (const b of await card(page).getByRole("button").filter({ hasNotText: "×" }).all()) {
        const label = await b.getAttribute("aria-label");
        if (label === "Close") continue; // the shared × of every pop-up
        expect((await b.boundingBox())!.height, (await b.textContent())!).toBeGreaterThanOrEqual(24);
      }
      await page.keyboard.press("Escape");
      await expect(card(page)).toHaveCount(0);
      await expect(title(page)).toBeFocused();
    });
  }

  test("a lost answer is asked for again, so the card doesn't stay on Checking… (#767)", async ({ page }) => {
    test.setTimeout(240_000);
    await page.clock.install();
    const lost = { "edit-mode": 0, "pnl-source": 0 };
    for (const rule of Object.keys(lost) as (keyof typeof lost)[]) {
      await page.route(`**/api/model/${rule}*`, (route) => (lost[rule]++ < 2 ? route.abort() : route.continue()));
    }
    await openModelFromPath(page, scratch(FIXTURE));
    await title(page).click();
    await expect(edit(page)).toContainText("Yes.", { timeout: 30_000 });
    expect(lost["edit-mode"]).toBeGreaterThan(2);
    expect(lost["pnl-source"]).toBeGreaterThan(2);
    // Answered: it stops asking.
    const asked = { ...lost };
    await page.clock.fastForward(120_000);
    expect(lost).toEqual(asked);
  });

  test("Unlock, from the card: a locked model and a protected file", async ({ page }) => {
    test.setTimeout(240_000);
    const locked = scratch(FIXTURE);
    await lock(page, "viewOnly", locked);
    for (const model of [locked, scratch(withLine("# PsyNeuView: protected"))]) {
      await open(page, model);
      await expect(page.getByTestId("model-title-read-only")).toBeVisible();
      await title(page).click();
      await page.getByTestId("model-card-unlock").click();
      // The card stays, with the new answer, and keeps the keyboard.
      await expect(edit(page)).toHaveText(/Yes\./);
      await expect(page.getByTestId("model-card-unlock")).toHaveCount(0);
      expect(await card(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);
      await expect(page.getByTestId("model-title-read-only")).toHaveCount(0);
      await expect(page.locator(".cm-content")).not.toHaveAttribute("aria-readonly", "true");
      await page.keyboard.press("Escape");
    }
  });

  test("Save a copy as… and Autosave settings…, from the card, open theirs and close it", async ({ page }) => {
    test.setTimeout(240_000);
    const { root, model } = checkoutTree("copy-599");
    await declareInstall(page, "github", root);
    await open(page, model);
    await title(page).click();
    await page.getByTestId("model-card-save-copy").click();
    await expect(page.getByTestId("save-copy-dialog")).toBeVisible();
    await expect(card(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("save-copy-dialog")).toHaveCount(0);

    await title(page).click();
    await page.getByTestId("model-card-autosave-settings").click();
    await expect(page.getByTestId("setting-autosave")).toBeVisible();
    await expect(card(page)).toHaveCount(0);
  });

  test("your own checkout: turn off edits to it and allow them again, from the mark's card", async ({ page }) => {
    test.setTimeout(240_000);
    const { root, model } = checkoutTree("toggle-599");
    await declareInstall(page, "local", root);
    await open(page, model);
    const mark = page.getByTestId("editing-psyneulink-mark");
    await expect(mark).toHaveText("Editing PsyNeuLink");
    await expect(mark).toHaveAttribute("data-tip", /saving changes PsyNeuLink itself/);
    expect((await mark.boundingBox())!.height).toBeGreaterThanOrEqual(24);

    // The mark opens the card, and closes it again.
    await mark.click();
    await expect(card(page)).toBeVisible();
    await mark.click();
    await expect(card(page)).toHaveCount(0);
    await mark.click();

    await page.getByTestId("model-card-checkout-edits").click();
    await expect(edit(page)).toContainText("you turned off edits to that checkout");
    await expect(mark).toHaveCount(0);
    await expect(page.getByTestId("model-title-read-only")).toBeVisible();
    await expect(page.locator(".cm-content")).toHaveAttribute("aria-readonly", "true");

    // Locked too: the card says the lock is still there afterward.
    await lock(page, "viewOnly", model);
    await open(page, model);
    await title(page).click();
    await expect(edit(page)).toContainText("This model is locked too");
    await page.getByTestId("model-card-checkout-edits").click();
    await expect(edit(page)).toContainText("It is locked");
    await expect(edit(page)).toContainText("other files in your PsyNeuLink checkout can still be edited");
    await page.getByTestId("model-card-unlock").click();
    await expect(edit(page)).toContainText("saving changes PsyNeuLink itself");
    await expect(mark).toBeVisible();
  });

  test("Convert, from the card, asks first; a read-only script has none, anywhere", async ({ page }) => {
    test.setTimeout(240_000);
    const model = scratch(SCRIPT);
    await open(page, model);
    await title(page).click();
    await page.getByTestId("model-card-convert").click();
    await expect(page.getByTestId("convert-confirm-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("convert-confirm-dialog")).toHaveCount(0);
    await expect(card(page)).toBeVisible();
    expect(readFileSync(model, "utf8")).toBe(SCRIPT);

    await lock(page, "viewOnly", model);
    await open(page, model);
    await title(page).click();
    await expect(page.getByTestId("model-card-format")).toContainText("Save a copy as… gives you a copy that can");
    await expect(page.getByRole("button", { name: "Convert to Standard Format" })).toHaveCount(0);
  });

  test("what needs attention stays on the bar: the unsaved dot and autosave that isn't saving", async ({ page }) => {
    test.setTimeout(240_000);
    const model = scratch(FIXTURE);
    await setAutosave(page, { enabled: true, seconds: 2 });
    await open(page, model);
    const status = page.getByTestId("autosave-status");
    // Saving as it should is not news.
    await expect(status).toHaveCount(0);
    await title(page).click();
    await expect(page.getByTestId("model-card-autosave-status")).toHaveText("Autosave on");
    await page.keyboard.press("Escape");

    // The code has an error: it waits, and says so.
    await type(page, `${FIXTURE}\nthis is not python (\n`);
    const dot = page.getByTestId("unsaved-dot");
    await expect(dot).toBeVisible();
    const d = (await dot.boundingBox())!;
    expect(Math.min(d.width, d.height)).toBeGreaterThanOrEqual(24);
    await expect(status).toHaveText("Autosave waiting: code has an error", { timeout: 30_000 });
    expect((await status.boundingBox())!.height).toBeGreaterThanOrEqual(24);
    await expect(status).toHaveAccessibleName("Autosave waiting: code has an error: model details");
    await status.click();
    await expect(page.getByTestId("model-card-autosave")).toContainText("a half-typed edit is never written");
    await page.keyboard.press("Escape");

    // Fixed: saved by itself, though the bar shows nothing about it.
    const edited = `${FIXTURE}\n# edited (#599)\n`;
    await type(page, edited);
    await expect.poll(() => readFileSync(model, "utf8"), { timeout: 30_000 }).toBe(edited);
    await expect(status).toHaveCount(0);
    await expect(dot).toHaveCount(0);
    await title(page).click();
    await expect(page.getByTestId("model-card-autosave-status")).toHaveText(/^Autosaved (just now|\d+ s ago)$/);
  });

  for (const width of [760, 900, 1440]) {
    test(`at ${width} px nothing moves when the card opens, and the row is as tall as with no model`, async ({ page }) => {
      test.setTimeout(240_000);
      const { root, model } = checkoutTree("widths-599");
      await declareInstall(page, "local", root);
      await setAutosave(page, { enabled: true, seconds: 2 });
      await open(page, model);
      await page.setViewportSize({ width, height: 800 });
      await type(page, `${FIXTURE}\nnot python (\n`);
      // Everything that can stand beside a name, at once.
      const marks = [page.getByTestId("unsaved-dot"), page.getByTestId("editing-psyneulink-mark"), page.getByTestId("autosave-status")];
      for (const m of marks) await expect(m).toBeVisible({ timeout: 30_000 });

      const boxes = () => page.getByTestId("app-toolbar").evaluate((bar) =>
        [bar, ...Array.from(bar.querySelectorAll("button, select"))]
          .filter((el) => !el.closest('[role="dialog"]'))
          .map((el) => {
            const r = el.getBoundingClientRect();
            return [el.getAttribute("data-testid"), r.left, r.top, r.width, r.height].join(" ");
          }));
      const before = await boxes();
      await title(page).click();
      await expect(card(page)).toBeVisible();
      expect(await boxes()).toEqual(before);
      // The card is in the window, all of it.
      const c = (await card(page).boundingBox())!;
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.x + c.width).toBeLessThanOrEqual(width);
      expect(c.y + c.height).toBeLessThanOrEqual(800);
      await page.keyboard.press("Escape");

      // The title area is the toolbar's usual row, and its marks aren't cut.
      expect((await page.getByTestId("model-name").boundingBox())!.height).toBe(26);
      const cut = await page.getByTestId("model-badges").evaluate((b) => b.scrollWidth - b.clientWidth);
      expect(cut).toBeLessThanOrEqual(1);
      for (const m of marks) {
        const b = (await m.boundingBox())!;
        expect(b.x + b.width).toBeLessThanOrEqual(width);
      }
    });

    test(`at ${width} px a long Library name still says "read only"`, async ({ page }) => {
      test.setTimeout(240_000);
      const { root, model } = checkoutTree("long-599");
      const long = path.join(path.dirname(model), "A_Very_Long_Library_Model_Name_That_Cannot_Fit_In_A_Narrow_Toolbar_1994.py");
      copyFileSync(model, long);
      await declareInstall(page, "github", root);
      await open(page, long);
      await page.setViewportSize({ width, height: 800 });
      const words = page.getByTestId("model-title-read-only");
      await expect(words).toContainText("read only");
      const inside = await words.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const outer = el.closest('[data-testid="model-title"]')!.getBoundingClientRect();
        return r.right <= outer.right + 0.5 && r.right <= window.innerWidth;
      });
      expect(inside).toBe(true);
    });
  }

  test("a notice doesn't cover the model's name in a narrow window", async ({ page }) => {
    test.setTimeout(240_000);
    const model = scratch(FIXTURE);
    await lock(page, "viewOnly", model);
    await open(page, model);
    for (const width of [760, 900]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("about:blank");
      await page.goto("/");
      await page.getByTestId("open-menu").click();
      await page.getByTestId("open-menu-open-from-path").click();
      const prompt = page.locator('input[placeholder*="/path/to/model.py"]');
      await prompt.fill(model);
      await prompt.press("Enter");
      const notice = page.getByTestId("notification").first();
      await expect(notice).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId("model-title-read-only")).toBeVisible();
      await expect
        .poll(async () => {
          const n = await notice.boundingBox();
          const t = (await title(page).boundingBox())!;
          if (!n) return "gone";
          const over = n.x < t.x + t.width && t.x < n.x + n.width && n.y < t.y + t.height && t.y < n.y + n.height;
          return over ? "covered" : "clear";
        })
        .not.toBe("covered");
    }
  });

  test("Show tags beside the model name: off by default, on brings the tags back, and it is remembered", async ({ page }) => {
    test.setTimeout(240_000);
    const { root, model } = checkoutTree("setting-599");
    writeFileSync(model, SCRIPT);
    await declareInstall(page, "github", root);
    await open(page, model);
    await noTags(page);

    await page.getByTestId("settings-button").click();
    await page.getByTestId("settings-section-appearance").click();
    const setting = page.getByTestId("setting-model-tags");
    await expect(setting).not.toBeChecked();
    await setting.check();
    await page.keyboard.press("Escape");
    const tags = async () => {
      await expect(page.getByTestId("format-badge")).toHaveAccessibleName("Python script · not standard format");
      await expect(page.getByTestId("pnl-source-badge")).toHaveAccessibleName("PsyNeuLink from GitHub · read only");
      await expect(page.getByTestId("model-title-source")).toHaveText("Library");
      await expect(line(page)).toHaveCount(0);
      // The name is spoken with "read only" either way.
      await expect(title(page)).toHaveAttribute("aria-label", /, read only: model details$/);
    };
    await tags();
    // The tag's note doesn't offer a conversion the server would refuse.
    await page.getByTestId("format-badge").click();
    await expect(page.getByTestId("format-note")).toBeVisible();
    await expect(page.getByTestId("format-note-convert")).toHaveCount(0);
    await page.keyboard.press("Escape");

    // Remembered.
    await open(page, model);
    await tags();

    // Off again: back to the quiet line.
    await page.getByTestId("settings-button").click();
    await setting.uncheck();
    await page.keyboard.press("Escape");
    await noTags(page);
    await expect(line(page)).toHaveText(/ · read only$/);
  });
});

test.describe("title area pictures (#599)", () => {
  test("each kind of model at three widths, and its card", async ({ page }) => {
    const dir = process.env.PNV_TITLE_AREA_SHOTS;
    test.skip(!dir, "pictures only: set PNV_TITLE_AREA_SHOTS to a folder");
    test.setTimeout(1_200_000);
    mkdirSync(dir!, { recursive: true });
    const stage = process.env.PNV_TITLE_AREA_STAGE ?? "after";
    let n = 0;
    for (const kind of KINDS) {
      n += 1;
      await kind.open(page);
      const base = path.join(dir!, `${String(n).padStart(2, "0")}-${kind.name.replace(/[^\w]+/g, "-").toLowerCase()}`);
      await expect(page.getByTestId("notification")).toHaveCount(0, { timeout: 20_000 });
      for (const width of [760, 900, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await page.mouse.move(width / 2, 700);
        await expect(page.getByRole("tooltip")).toHaveCount(0);
        await page.screenshot({ path: `${base}-${width}-${stage}.png`, clip: { x: 0, y: 0, width, height: 110 } });
      }
      await title(page).click();
      await expect(card(page)).toBeVisible();
      await expect(page.getByTestId("model-card-pnl")).not.toContainText("…");
      await page.mouse.move(40, 780);
      await page.screenshot({ path: `${base}-card-${stage}.png` });
      await page.keyboard.press("Escape");
      await declareInstall(page, null);
    }
  });
});
