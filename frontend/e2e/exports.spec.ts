/**
 * Every export, in a browser and in the Mac app (PsyNeuView-MacApp#135): run
 * as JSON, YAML and CSV, learned weights, trials, the four Save a copy
 * formats, diagnostics and the diary.
 *
 * In a browser each is a download. The Mac app is played by a stub of its
 * `pnvFile` bridge that, like the app, is told before the link is clicked,
 * takes the file and answers for the save panel: saved, canceled, failed, or
 * an app too old to save (where a click would replace the page, so there must
 * be none). The app's half is tested in its own web view, with this same
 * helper, in PsyNeuView-MacApp's PageExportTests.
 */
import { readFileSync } from "fs";
import type { Page } from "@playwright/test";
import { mutatingTest as test, expect } from "./test-base";

type Answer = "saved" | "canceled" | "failed" | "old-app";

interface Taken {
  name: string;
  /** Latin-1, so a zip survives the trip. */
  bytes: string;
  announced: boolean;
}

/** The Mac app's side. `__answer` is what the save panel does next. */
async function stubMacApp(page: Page, answer: Answer) {
  await page.addInitScript((first) => {
    const w = window as any;
    w.__answer = first;
    w.__taken = [];
    let announced: string | null = null;
    let file: Promise<void> = Promise.resolve();
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (!this.download) return click.call(this);
      const name = this.download;
      const said = announced !== null;
      file = fetch(this.href)
        .then((r) => r.arrayBuffer())
        .then((b) => {
          let bytes = "";
          for (const x of new Uint8Array(b)) bytes += String.fromCharCode(x);
          w.__taken.push({ name, bytes, announced: said });
        });
    };
    w.webkit = {
      messageHandlers: {
        pnvFile: {
          postMessage: async (body: any) => {
            if (!String(body.op).startsWith("export")) return { path: null };
            if (w.__answer === "old-app") throw new Error(`pnvFile: unknown op '${body.op}'`);
            if (body.op === "export") {
              announced = body.id;
              return { ready: true };
            }
            if (body.id !== announced) throw new Error("The app doesn't know this export.");
            await file;
            announced = null;
            const name = w.__taken.at(-1).name;
            if (w.__answer === "canceled") return { canceled: true };
            if (w.__answer === "failed") throw new Error(`${name} couldn't be saved in ~/Exports. The disk is full.`);
            return { saved: true, name, folder: "~/Exports", path: `/Users/me/Exports/${name}` };
          },
        },
      },
    };
  }, answer);
}

const setAnswer = (page: Page, answer: Answer) => page.evaluate((a) => void ((window as any).__answer = a), answer);
const taken = (page: Page): Promise<Taken[]> => page.evaluate(() => (window as any).__taken);

async function openTrainedXor(page: Page) {
  // A diary to export, started before the page opens so the page shows it.
  await page.request.post("/api/diary/stop");
  const made = await page.request.post("/api/diary/start", { data: { title: "Exports" } });
  expect(made.ok(), await made.text()).toBe(true);
  // PsyNeuLink can't write this model's MDF as JSON (a numpy array in it), so
  // the server's answer is stood in for; the other formats are its own.
  await page.route("**/api/model/export-mdf", (route) =>
    route.request().postDataJSON().fmt === "json"
      ? route.fulfill({ contentType: "application/json", body: '{"xor_learning": {"format": "ModECI MDF"}}' })
      : route.continue(),
  );
  await page.goto("/");
  await page.getByTestId("open-menu").click();
  await page.getByTestId("file-menu-open").click();
  await page.getByRole("button", { name: "XOR Learning", exact: true }).click();
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("status-bar")).toHaveCount(0, { timeout: 30_000 });
  // A run to export, then weights to export.
  await page.getByTestId("tab-run").click();
  await page.getByTestId("run-panel").getByRole("button", { name: /Run Model/ }).click();
  await expect(page.getByTestId("run-panel").getByRole("button", { name: "CSV", exact: true }).first()).toBeVisible({ timeout: 60_000 });
  await page.getByText("Learn", { exact: true }).first().click();
  await page.getByTestId("learn-epochs").fill("2");
  await page.getByRole("button", { name: /Start Learning/i }).click();
  await expect(page.getByTestId("learn-weights-status")).toContainText("Weights: learned", { timeout: 120_000 });
}

interface Export {
  what: string;
  /** Press the button; what is left open is closed by `after`. */
  press: (page: Page) => Promise<void>;
  after?: (page: Page) => Promise<void>;
  name: RegExp;
  check: (bytes: string) => void;
}

const utf8 = (bytes: string) => Buffer.from(bytes, "latin1").toString("utf8");

const runExport = (button: string, name: RegExp, check: Export["check"]): Export => ({
  what: `run ${button}`,
  press: async (page) => {
    await page.getByTestId("tab-run").click();
    await page.getByTestId("run-panel").getByRole("button", { name: button, exact: true }).first().click();
  },
  name,
  check,
});

const weights = (format: "csv" | "yaml"): Export => ({
  what: `weights ${format}`,
  press: async (page) => {
    await page.getByText("Learn", { exact: true }).first().click();
    await page.getByTestId(`learn-weights-export-${format}`).click();
  },
  name: new RegExp(`^xor_learning\\.weights\\.${format}$`),
  check: (b) => expect(b.length).toBeGreaterThan(50),
});

const trials = (format: "csv" | "yaml"): Export => ({
  what: `trials ${format}`,
  press: async (page) => {
    await page.getByTestId("tab-run").click();
    await page.getByTestId("run-trial-set-menu-button").click();
    await page.getByTestId(`trial-set-menu-export-${format}`).click();
  },
  name: new RegExp(`^\\w+\\.${format}$`),
  check: (b) => expect(b.length).toBeGreaterThan(5),
});

const copy = (format: string, name: RegExp, check: Export["check"]): Export => ({
  what: `copy ${format}`,
  press: async (page) => {
    const dialog = page.getByTestId("save-copy-dialog");
    if (!(await dialog.isVisible())) {
      await page.getByTestId("open-menu").click();
      await page.getByTestId("toolbar-save-copy").click();
    }
    await dialog.locator("select").nth(0).selectOption("download");
    await dialog.locator("select").nth(1).selectOption(format);
    await dialog.getByRole("button", { name: "Download", exact: true }).click();
  },
  after: async (page) => {
    const dialog = page.getByTestId("save-copy-dialog");
    if (await dialog.isVisible()) await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  },
  name,
  check,
});

const EXPORTS: Export[] = [
  runExport("JSON", /^xor_learning\.run\..*\.json$/, (b) => expect(JSON.parse(utf8(b)).format).toBe("psyneuview-run/v1")),
  runExport("YAML", /^xor_learning\.run\..*\.yaml$/, (b) => expect(b).toContain("format: psyneuview-run/v1")),
  runExport("CSV", /^xor_learning\.results\..*\.csv$/, (b) => expect(b).toMatch(/^trial,output/)),
  weights("csv"),
  weights("yaml"),
  trials("csv"),
  trials("yaml"),
  copy("py", /^xor_learning\.py$/, (b) => expect(b).toContain("import psyneulink")),
  copy("pnlproject", /^xor_learning\.pnlproject$/, (b) => {
    // A whole zip: its first entry, and the end record at its end.
    expect(b.slice(0, 4)).toBe("PK\x03\x04");
    expect(b.slice(-22, -18)).toBe("PK\x05\x06");
  }),
  copy("mdf-yaml", /^xor_learning\.mdf\.yaml$/, (b) => expect(b.length).toBeGreaterThan(100)),
  copy("mdf-json", /^xor_learning\.mdf\.json$/, (b) => expect(JSON.parse(utf8(b))).toBeTruthy()),
  {
    what: "diagnostics",
    press: async (page) => {
      await page.getByTestId("settings-button").click();
      await page.getByTestId("settings-section-about").click();
      await page.getByTestId("download-diagnostics").click();
    },
    after: async (page) => {
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("download-diagnostics")).toBeHidden();
    },
    name: /^psyneuview-diagnostics-.*\.json$/,
    check: (b) => expect(JSON.parse(utf8(b)).version).toBe(1),
  },
  {
    what: "diary",
    press: async (page) => {
      await page.getByTestId("open-menu").click();
      await page.getByTestId("file-menu-diary").click();
      await page.getByTestId("diary-panel-export").click();
    },
    after: async (page) => {
      await page.getByTestId("diary-panel-close").click();
      await expect(page.getByTestId("diary-panel")).toBeHidden();
    },
    name: /^diary-.*\.md$/,
    check: (b) => expect(utf8(b)).toMatch(/^# /),
  },
];

const notice = (page: Page, text: string | RegExp) => page.getByTestId("notification-stack").getByText(text);

test.afterEach(async ({ page }) => {
  await page.request.post("/api/diary/stop");
});

test("in a browser every export is a download", { tag: "@ci" }, async ({ page }) => {
  test.setTimeout(240_000);
  await openTrainedXor(page);
  for (const e of EXPORTS) {
    await test.step(e.what, async () => {
      const [download] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), e.press(page)]);
      expect(download.suggestedFilename()).toMatch(e.name);
      e.check(readFileSync(await download.path(), "latin1"));
      await expect(notice(page, `Downloaded ${download.suggestedFilename()}.`).first()).toBeVisible();
      await e.after?.(page);
    });
  }
});

test("in the Mac app every export goes to the save panel, and says where it went", { tag: "@ci" }, async ({ page }) => {
  test.setTimeout(240_000);
  await stubMacApp(page, "canceled");
  await openTrainedXor(page);
  const address = page.url();
  let count = 0;
  for (const e of EXPORTS) {
    await test.step(e.what, async () => {
      // Cancel: nothing is said, and a dialog stays to try again.
      await setAnswer(page, "canceled");
      await e.press(page);
      await expect.poll(async () => (await taken(page)).length, { timeout: 60_000 }).toBe(++count);
      const offered = (await taken(page))[count - 1];
      expect(offered.announced, "the app is told before the click").toBe(true);
      expect(offered.name).toMatch(e.name);
      e.check(offered.bytes);
      await expect(notice(page, `Saved ${offered.name} in ~/Exports.`)).toHaveCount(0);
      if (e.what.startsWith("copy")) await expect(page.getByTestId("save-copy-dialog")).toBeVisible();
      await e.after?.(page);

      await setAnswer(page, "saved");
      await e.press(page);
      await expect.poll(async () => (await taken(page)).length, { timeout: 60_000 }).toBe(++count);
      const { name } = (await taken(page))[count - 1];
      await expect(notice(page, `Saved ${name} in ~/Exports.`)).toBeVisible();
      if (e.what.startsWith("copy")) await expect(page.getByTestId("save-copy-dialog")).toBeHidden();
      await e.after?.(page);
    });
  }
  expect(page.url()).toBe(address);
});

test("what an export from Settings did is said in front of Settings, not behind it (#767)", { tag: "@ci" }, async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await stubMacApp(page, "saved");
  await openTrainedXor(page);
  await EXPORTS.find((e) => e.what === "diagnostics")!.press(page);
  const said = page.getByTestId("notification").filter({ hasText: /^.?Saved psyneuview-diagnostics-.* in ~\/Exports\./ });
  await expect(said).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("settings-panel")).toBeVisible();
  // On top at its middle, and clear of the dialog itself.
  const [n, dialog] = [(await said.boundingBox())!, (await page.getByTestId("settings-panel").boundingBox())!];
  expect(
    await said.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }),
    "nothing lies over the message",
  ).toBe(true);
  expect(n.y + n.height <= dialog.y || n.y >= dialog.y + dialog.height || n.x >= dialog.x + dialog.width || n.x + n.width <= dialog.x).toBe(true);
  // Its × works, and Settings stays.
  await said.getByTestId("notification-dismiss").click();
  await expect(said).toHaveCount(0);
  await expect(page.getByTestId("settings-panel")).toBeVisible();
});

test("a failure is said in the app's words, and an older Mac app keeps the page and offers a copy", { tag: "@ci" }, async ({ page }) => {
  test.setTimeout(240_000);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await stubMacApp(page, "failed");
  await openTrainedXor(page);
  await EXPORTS[0].press(page);
  await expect(notice(page, /^Couldn't export the run: xor_learning\.run\..*\.json couldn't be saved in ~\/Exports\. The disk is full\.$/)).toBeVisible();

  await setAnswer(page, "old-app");
  const before = (await taken(page)).length;
  await EXPORTS[2].press(page);
  await expect(notice(page, /^Couldn't export the results: This version of the Mac app can't save exported files\. Update/)).toBeVisible();
  await page.getByTestId("export-copy-instead").click();
  await expect(notice(page, "Copied the results.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^trial,output/);
  while (await page.getByTestId("notification-dismiss").count()) await page.getByTestId("notification-dismiss").first().click();
  for (const e of EXPORTS.slice(3)) {
    await e.press(page);
    const said = page.getByTestId("notification").filter({ hasText: "can't save exported files" });
    await expect(said, e.what).toHaveCount(1, { timeout: 60_000 });
    if (e.what.startsWith("copy")) {
      // The dialog is out of the notice's way: a retry can't help here.
      await expect(page.getByTestId("save-copy-dialog")).toBeHidden();
      await expect(said.getByTestId("export-copy-instead")).toHaveCount(e.what === "copy pnlproject" ? 0 : 1);
    }
    await e.after?.(page);
    await said.getByTestId("notification-dismiss").click();
  }
  // Not one click: in such an app it would open the file over the page.
  expect((await taken(page)).length).toBe(before);
});
