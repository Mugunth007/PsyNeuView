/**
 * Install and restart while an app update downloads (PsyNeuView-MacApp#130).
 *
 * The owner clicked Install and restart while the app was downloading the
 * update, and nothing happened. Now the notice says how far along the
 * download is, the click is remembered, it can be cancelled, and every
 * failure says so with Try again. Before any restart, unsaved changes are
 * asked about, a diary note that isn't added stops it, and an export whose
 * save panel is open is finished first (#616, PsyNeuView-MacApp#135).
 *
 * The app's pnvSettings bridge is stubbed and answers as the app does
 * (Services/UpdateFlow.swift); `progress(page, …)` plays the download. The
 * real app, its updater and a real download are tested by PsyNeuView-MacApp's
 * upgrade test, on a Mac runner.
 */
import { readOnlyTest as test, mutatingTest, expect } from "./test-base";
import { mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { fixturePath } from "./fixtures";

type Page = import("@playwright/test").Page;

const IDLE = {
  state: "idle", version: null, percent: null, slow: false, minutesLeft: null, stalled: false,
  restartWhenReady: false, message: null, startedOver: false,
};

/** The app's bridge. `updateProgress: undefined` is an app from before #130. */
async function stubMacApp(page: Page, extra: Record<string, unknown> = {}) {
  await page.addInitScript(
    ({ x, idle }) => {
      const w = window as any;
      const state: any = {
        install: { running: "PsyNeuView 0.6.29, included with this app", choice: "bundled",
          checkoutPath: null, includedVersion: "0.6.29", recentCheckouts: [] },
        app: { name: "PsyNeuView", version: "0.6.21", build: "0.6.21", builtAt: null },
        autoRestart: false, launchAtLogin: false, developerMode: false,
        reportSendWith: "ask", reportSendTo: "", reportSendToDefault: "contact@example.org",
        autoInstallUpdates: true, checkForUpdates: true, autoInstallOffer: false,
        lastUpdateCheck: null, justUpdated: null,
        appUpdate: { available: true, version: "0.6.22" },
        actions: ["checkNow", "restartPsyNeuView", "openLogs", "startReport"],
        updateProgress: idle,
        ...x,
      };
      if (x.olderApp) delete state.updateProgress;
      const copy = (v: any) => JSON.parse(JSON.stringify(v));
      w.__progress = (patch: any) => {
        state.updateProgress = { ...state.updateProgress, ...patch };
        window.dispatchEvent(new CustomEvent("pnv:app-update-progress", { detail: copy(state.updateProgress) }));
        return !!w.__pnvHandlesUpdateProgress;
      };
      /** Downloaded: what the app sends, then, after a click, its restart event. */
      w.__ready = () => {
        const armed = state.updateProgress?.restartWhenReady;
        state.appUpdate = { available: true, version: "0.6.22", readyToInstall: true };
        if (state.updateProgress) state.updateProgress = { ...idle, version: "0.6.22" };
        window.dispatchEvent(new CustomEvent("pnv:mac-settings-changed", { detail: copy(state) }));
        if (!armed) return null;
        const e = "pnv:restart-to-update";
        (w.__pnvMenuRequests ??= {})[e] = true;
        window.dispatchEvent(new CustomEvent(e));
        return !!w.__pnvMenuHandles?.[e];
      };
      w.__ops = [];
      w.webkit = { messageHandlers: { pnvSettings: { postMessage: async (body: any) => {
        w.__ops.push(body.op);
        const p = state.updateProgress;
        if (p) {
          const active = ["checking", "downloading", "preparing"].includes(p.state);
          if (body.op === "installUpdate") w.__progress(active ? { restartWhenReady: true } : { state: "checking", restartWhenReady: true });
          if (body.op === "cancelUpdateRestart") w.__progress({ restartWhenReady: false, state: state.autoInstallUpdates ? p.state : "idle" });
          if (body.op === "retryUpdate") w.__progress({ state: "checking", restartWhenReady: true, message: null });
          if (body.op === "dismissUpdateFailure") w.__progress({ state: "idle", message: null });
        }
        return copy(state);
      } } } };
    },
    { x: extra, idle: IDLE },
  );
}

const ops = (page: Page) => page.evaluate(() => (window as any).__ops as string[]);
const progress = (page: Page, patch: Record<string, unknown>) => page.evaluate((x) => (window as any).__progress(x), patch);
const ready = (page: Page) => page.evaluate(() => (window as any).__ready());
const notice = (page: Page) => page.getByTestId("app-update-notice");
const text = (page: Page) => page.getByTestId("app-update-text");
const downloading = (percent: number | null = 40) => ({ state: "downloading", version: "0.6.22", percent });

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function openApp(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("app-toolbar")).toBeVisible({ timeout: 30_000 });
}

test.describe("An app update downloading (PsyNeuView-MacApp#130)", { tag: "@ci" }, () => {
  test("the notice says how far along it is, then offers Restart to update", async ({ page }) => {
    await stubMacApp(page);
    await openApp(page);
    expect(await progress(page, downloading()), "the app learns the page shows it").toBe(true);
    await expect(text(page)).toHaveText("Downloading 0.6.22… 40%");
    await expect(notice(page)).toHaveAttribute("data-kind", "progress-downloading");
    await shot(page, "01-downloading");
    await progress(page, { percent: 80 });
    await expect(text(page)).toHaveText("Downloading 0.6.22… 80%");
    expect(await ready(page)).toBeNull();
    await expect(text(page)).toHaveText("PsyNeuView 0.6.22 is ready. It installs when you quit.");
    await expect(page.getByTestId("app-update-restart")).toHaveText("Restart to update to 0.6.22");
    expect(await ops(page), "nothing restarts without a click").not.toContain("installAndRelaunch");
  });

  test("a click during the download is remembered, and restarts when it is ready", async ({ page }) => {
    await stubMacApp(page);
    await openApp(page);
    await progress(page, downloading());
    await page.getByTestId("app-update-restartWhenReady").click();
    await expect(text(page)).toHaveText("PsyNeuView will restart when 0.6.22 has downloaded (40%).");
    await shot(page, "02-click-remembered");
    expect(await ready(page), "the page takes the restart").toBe(true);
    await expect.poll(() => ops(page)).toContain("installAndRelaunch");
  });

  test("Cancel takes the click back, and the download goes on", async ({ page }) => {
    await stubMacApp(page);
    await openApp(page);
    await progress(page, downloading());
    await page.getByTestId("app-update-restartWhenReady").click();
    await page.getByTestId("app-update-cancelRestart").click();
    await expect(text(page)).toHaveText("Downloading 0.6.22… 40%");
    await ready(page);
    await expect(page.getByTestId("app-update-restart")).toBeVisible();
    expect(await ops(page)).not.toContain("installAndRelaunch");
  });

  test("with automatic install off, one click downloads, then restarts", async ({ page }) => {
    await stubMacApp(page, { autoInstallUpdates: false });
    await openApp(page);
    await page.getByTestId("app-update-install").click();
    await expect(text(page)).toHaveText("Getting the update…");
    await progress(page, downloading(10));
    await expect(text(page)).toHaveText("PsyNeuView will restart when 0.6.22 has downloaded (10%).");
    await progress(page, { state: "preparing", percent: null });
    await expect(text(page)).toHaveText("Preparing 0.6.22. PsyNeuView will restart when it's ready.");
    await ready(page);
    await expect.poll(() => ops(page)).toContain("installAndRelaunch");
  });

  test("with automatic install off, Cancel goes back to Install and restart", async ({ page }) => {
    await stubMacApp(page, { autoInstallUpdates: false });
    await openApp(page);
    await page.getByTestId("app-update-install").click();
    await progress(page, downloading(10));
    await page.getByTestId("app-update-cancelRestart").click();
    await expect(page.getByTestId("app-update-install")).toBeVisible();
  });

  test("slow, stuck and unknown size say so; no number is made up", async ({ page }) => {
    await stubMacApp(page);
    await openApp(page);
    await progress(page, { ...downloading(12), slow: true, minutesLeft: 9 });
    await expect(text(page)).toHaveText("Downloading 0.6.22… 12%. Slow connection: about 9 min left.");
    await shot(page, "03-slow");
    await progress(page, { slow: false, minutesLeft: null, stalled: true });
    await expect(text(page)).toHaveText("Downloading 0.6.22… 12%. Nothing is arriving; still trying.");
    await shot(page, "04-stalled");
    await progress(page, { stalled: false, percent: null });
    await expect(text(page)).toHaveText("Downloading 0.6.22…");
  });

  test("a failed download says why; Try again tries, OK hides it", async ({ page }) => {
    await stubMacApp(page);
    await openApp(page);
    const why = "The download of PsyNeuView 0.6.22 was cut off. Check your internet connection, then try again.";
    await progress(page, { state: "failed", version: "0.6.22", percent: null, message: why });
    await expect(text(page)).toHaveText(why);
    await expect(text(page)).toHaveAttribute("data-tip", why);
    await shot(page, "05-failed");
    await page.getByTestId("app-update-retry").click();
    await expect(text(page)).toHaveText("Getting the update…");
    expect(await ops(page)).toContain("retryUpdate");
    await progress(page, { state: "failed", message: why, restartWhenReady: false });
    await page.getByTestId("app-update-dismiss").click();
    await expect(page.getByTestId("app-update-install")).toBeVisible();
  });

  test("a download that starts over says so in the tooltip", async ({ page }) => {
    await stubMacApp(page, { updateProgress: { ...IDLE, ...downloading(3), startedOver: true } });
    await openApp(page);
    await expect(text(page)).toHaveText("Downloading 0.6.22… 3%");
    await expect(text(page)).toHaveAttribute("data-tip", /quit before the last download finished, so it starts over/);
  });

  test("Later hides the download; Settings still shows and offers it", async ({ page }) => {
    await stubMacApp(page);
    await openApp(page);
    await progress(page, downloading());
    await page.getByTestId("app-update-later").click();
    await expect(notice(page)).toHaveCount(0);
    await page.getByTestId("settings-button").click();
    await page.getByTestId("settings-section-general").click();
    await expect(page.getByTestId("update-progress-in-settings")).toHaveText("Downloading 0.6.22… 40%");
    await page.getByTestId("update-step-restartWhenReady").click();
    await expect(page.getByTestId("update-progress-in-settings")).toHaveText("PsyNeuView will restart when 0.6.22 has downloaded (40%).");
    await page.getByTestId("settings-group-updates").scrollIntoViewIfNeeded();
    await shot(page, "06-settings");
    // Being waited for, it shows in the notice again.
    await expect(notice(page)).toHaveAttribute("data-restart", "true");
  });

  test("the PsyNeuView menu offers the same step", async ({ page }) => {
    await stubMacApp(page);
    await openApp(page);
    const item = page.getByTestId("app-menu-update");
    const open = () => page.getByTestId("app-menu-button").click();
    await open();
    await expect(item).toHaveText("Install 0.6.22 and restart");
    await page.keyboard.press("Escape");
    await progress(page, downloading());
    await open();
    await expect(item).toHaveText("Restart when 0.6.22 has downloaded (40% downloaded)");
    await shot(page, "07-menu");
    await item.click();
    await expect(text(page)).toHaveText("PsyNeuView will restart when 0.6.22 has downloaded (40%).");
    await open();
    await item.click();
    await expect(text(page)).toHaveText("Downloading 0.6.22… 40%");
  });

  test("an app from before this: the click gets words, not silence", async ({ page }) => {
    await stubMacApp(page, { olderApp: true });
    await openApp(page);
    await page.getByTestId("app-update-install").click();
    await expect(text(page)).toHaveText("PsyNeuView 0.6.22 is still downloading. Restart to update appears here when it's ready.");
    expect(await ops(page)).toContain("installUpdate");
    await ready(page);
    await expect(page.getByTestId("app-update-restart")).toHaveText("Restart to update to 0.6.22");
  });
});

/** A model open with a line typed and not saved. Returns its file. */
async function openWithUnsavedEdit(page: Page): Promise<string> {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "pnv-update-")), "update_model.py");
  writeFileSync(file, readFileSync(fixturePath("two_mech_projection"), "utf8"));
  // With the app's file bridge its own panel picks the file; without, the page asks.
  const panel = await page.evaluate((f) => {
    (window as any).__picks = f;
    return !!(window as any).webkit.messageHandlers.pnvFile;
  }, file);
  await page.getByTestId("open-menu").click();
  await page.getByTestId("open-menu-open-from-path").click();
  if (!panel) {
    const prompt = page.locator('input[placeholder*="/path/to/model.py"]');
    await prompt.fill(file);
    await prompt.press("Enter");
  }
  await page.getByRole("button", { name: /^Skip$/ }).click({ timeout: 5000 }).catch(() => {});
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });
  expect(await page.evaluate(() => (window as any).__pnvHasUnsavedWork())).toBe(false);
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("\n# an unsaved note\n");
  await expect(page.getByTestId("unsaved-dot")).toBeVisible();
  expect(await page.evaluate(() => (window as any).__pnvHasUnsavedWork())).toBe(true);
  return file;
}

mutatingTest.describe("An app update and unsaved changes (PsyNeuView-MacApp#130)", { tag: "@ci" }, () => {
  mutatingTest("the remembered restart asks first; Cancel keeps the work and the update", async ({ page }) => {
    mutatingTest.setTimeout(180_000);
    await stubMacApp(page);
    await openApp(page);
    await openWithUnsavedEdit(page);

    await progress(page, downloading());
    await page.getByTestId("app-update-restartWhenReady").click();
    await ready(page);
    const dialog = page.getByTestId("restart-psyneuview");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Save your changes before updating?");
    await expect(dialog.getByTestId("restart-psyneuview-explain")).toContainText("The update is ready");
    await shot(page, "08-unsaved");
    await dialog.getByTestId("restart-psyneuview-cancel").click();
    expect(await ops(page)).not.toContain("installAndRelaunch");
    await expect(page.getByTestId("unsaved-dot")).toBeVisible();

    await page.getByTestId("app-update-restart").click();
    await dialog.getByTestId("restart-psyneuview-dont-save").click();
    await expect.poll(() => ops(page)).toContain("installAndRelaunch");
  });

  mutatingTest("with a diary recording: the Save is in the diary, and recording carries on after the restart", async ({ page }) => {
    mutatingTest.setTimeout(180_000);
    const { id } = (await (await page.request.post("/api/diary/start", { data: { title: "Update" } })).json()).active;
    const kinds = async () =>
      (await (await page.request.get(`/api/diary/session?id=${id}`)).json()).records.map((r: { kind: string }) => r.kind);
    try {
      await stubMacApp(page);
      await openApp(page);
      const file = await openWithUnsavedEdit(page);
      // A slow trip to the diary: the restart has to wait for the Save's entry.
      let arrived = false;
      await page.route("**/api/diary/entries", async (route) => {
        const save = route.request().postDataJSON().kind === "save";
        if (save) await new Promise((r) => setTimeout(r, 700));
        await route.continue();
        if (save) arrived = true;
      });
      await page.exposeFunction("__diaryArrived", () => arrived);
      await page.evaluate(() => {
        const bridge = (window as any).webkit.messageHandlers.pnvSettings;
        const post = bridge.postMessage;
        bridge.postMessage = async (body: any) => {
          if (body.op === "installAndRelaunch") (window as any).__arrivedFirst = await (window as any).__diaryArrived();
          return post(body);
        };
      });

      // A note typed and not added stops the restart, and says so.
      await page.getByTestId("diary-pill").getByRole("button").first().click();
      await page.getByTestId("diary-note-text").fill("half a thought");
      await ready(page);
      await page.evaluate(() => {
        (window as any).__pnvMenuRequests = { "pnv:restart-to-update": true };
        window.dispatchEvent(new CustomEvent("pnv:restart-to-update"));
      });
      await expect(page.getByTestId("notification-stack")).toContainText("Your diary note isn't added yet.");
      await expect(page.getByTestId("restart-psyneuview")).toHaveCount(0);
      expect(await ops(page)).not.toContain("installAndRelaunch");
      await page.getByTestId("diary-note-add").click();
      await expect(page.getByTestId("diary-note-text")).toHaveValue("");
      await page.getByTestId("diary-panel-close").click();

      await page.getByTestId("app-update-restart").click();
      await page.getByTestId("restart-psyneuview-save").click();
      await expect.poll(() => ops(page)).toContain("installAndRelaunch");
      expect(await page.evaluate(() => (window as any).__arrivedFirst), "the diary has the Save before the app restarts").toBe(true);
      expect(readFileSync(file, "utf8")).toContain("# an unsaved note");
      expect(await kinds()).toEqual(expect.arrayContaining(["open", "note", "save"]));

      // The new version's page: still the same session, still recording.
      await page.reload();
      await expect(page.getByTestId("diary-pill")).toBeVisible({ timeout: 30_000 });
      expect((await (await page.request.get("/api/diary")).json()).active).toMatchObject({ id, paused: false });
    } finally {
      await page.request.post("/api/diary/stop");
    }
  });

  mutatingTest("an export still asking where to save is finished first, and leaves everything as it was", async ({ page }) => {
    mutatingTest.setTimeout(180_000);
    await page.request.post("/api/diary/start", { data: { title: "Exporting" } });
    try {
      await stubMacApp(page);
      // The app's save panel, open until the test answers it.
      await page.addInitScript(() => {
        const w = window as any;
        HTMLAnchorElement.prototype.click = function () {
          w.__exported = this.download;
        };
        const answer = new Promise((resolve) => (w.__savePanel = resolve));
        w.webkit.messageHandlers.pnvFile = { postMessage: async (body: any) =>
          body.op === "export" ? { ready: true } : body.op === "exportResult" ? answer : { path: w.__picks } };
      });
      await openApp(page);
      const file = await openWithUnsavedEdit(page);
      const before = await page.locator(".cm-content").innerText();
      await page.getByTestId("diary-pill").getByRole("button").first().click();
      await page.getByTestId("diary-panel-export").click();
      await expect.poll(() => page.evaluate(() => (window as any).__exported)).toMatch(/^diary-.*\.md$/);
      await ready(page);
      await page.evaluate(() => {
        (window as any).__pnvMenuRequests = { "pnv:restart-to-update": true };
        window.dispatchEvent(new CustomEvent("pnv:restart-to-update"));
      });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await expect(page.getByTestId("restart-psyneuview"), "the question waits for the panel").toHaveCount(0);
      expect(await ops(page)).not.toContain("installAndRelaunch");

      await page.evaluate(() => (window as any).__savePanel({ saved: true, name: "diary.md", folder: "~/Documents", path: "/d/diary.md" }));
      await expect(page.getByTestId("notification-stack")).toContainText("Saved diary.md in ~/Documents.");
      // Then the question about the model; nothing the export touched changed.
      await page.getByTestId("restart-psyneuview-cancel").click();
      await page.getByTestId("diary-panel-close").click();
      await expect(page.getByTestId("unsaved-dot")).toBeVisible();
      await expect(page.getByTestId("model-name")).toContainText("update_model");
      expect(await page.locator(".cm-content").innerText()).toBe(before);
      expect(readFileSync(file, "utf8")).not.toContain("# an unsaved note");
      await expect(page.getByTestId("diary-pill")).toBeVisible();
      expect((await (await page.request.get("/api/diary")).json()).active).toMatchObject({ title: "Exporting", paused: false });
      expect(await ops(page)).not.toContain("installAndRelaunch");
    } finally {
      await page.request.post("/api/diary/stop");
    }
  });
});
