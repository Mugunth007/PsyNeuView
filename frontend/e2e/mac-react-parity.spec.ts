/**
 * Mac ↔ React parity (#729, PsyNeuView-MacApp#121): whatever the Mac app
 * offers natively is reachable from the page, each control shown only where
 * it can work.
 *
 *  - The PsyNeuView ▾ app menu: About PsyNeuView with the versions in its
 *    row, Check for Updates…, Settings…, a divider, Restart PsyNeuView and
 *    Restart model engine; Help ▾: Tutorials ▸, a divider,
 *    Keyboard Shortcuts, View Logs, Report a Problem… (owner, 2026-12-11).
 *  - The Mac app's own menus reach the page's commands (Restart PsyNeuView,
 *    Restart model engine, Tutorials) through window events.
 *  - The app's About PsyNeuView (`pnv:open-about`) opens Settings ▸ About,
 *    one home for About, which has everything the native About has: Copy
 *    versions (the app's own text), the test-build marker, other PsyNeuLink
 *    sources, where the app runs from and its data folder, and the startup line.
 *  - Settings ▸ General ▸ Updates ▸ Check now; Problem reports ▸ Start a
 *    report…; Developer ▸ Developer tools, the developer ones needing
 *    developer mode; Re-run setup….
 *  - Restart PsyNeuView never loses unsaved edits: it asks Save / Don't save /
 *    Cancel, or keeps them as a version when Versions is on.
 *  - In a browser: none of the app's items; View Logs shows the server's own
 *    log; Copy versions and Copy diagnostics work; a hosted PsyNeuView has
 *    no View Logs.
 *
 * The app's pnvSettings bridge is stubbed, as in mac-check-for-updates.spec.ts.
 */
import { mutatingTest, readOnlyTest as test, expect, closeTutorials } from "./test-base";
import { mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { fixturePath } from "./fixtures";

type Page = import("@playwright/test").Page;

const ALL_ACTIONS = [
  "checkNow", "restartPsyNeuView", "openLogs", "startReport", "runSetupWizard",
  "switchBranch", "pullCheckout", "runSelfCheck", "openAPIDocs", "copyBackendURL",
  "revealRepo", "openRepoInEditor", "copyDiagnostics",
];

const ABOUT_TEXT = [
  "PsyNeuView Test app 0.6.21, built from commit abc1234 — a test build (com.psyneuview.macapp.test)",
  "PsyNeuView 0.6.28, included with this app",
  "PsyNeuLink 0.21.0.0, installed from GitHub devel",
  "Other PsyNeuLink sources available: devel, pypi",
].join("\n");

/** The app's bridge, answering the #121 ops. `__refuse` maps an op to the app's reason. */
async function stubMacApp(page: Page, extra: Record<string, unknown> = {}) {
  await page.addInitScript(
    ({ x, actions, about }) => {
      const w = window as any;
      const state: any = {
        install: { running: "PsyNeuView 0.6.28, included with this app", choice: "bundled",
          checkoutPath: null, includedVersion: "0.6.28", recentCheckouts: [] },
        app: { name: "PsyNeuView Test", version: "0.6.21", build: "0.6.21", builtAt: null },
        autoRestart: false, launchAtLogin: false, developerMode: false,
        reportSendWith: "ask", reportSendTo: "", reportSendToDefault: "contact@example.org",
        autoInstallUpdates: false, checkForUpdates: true, autoInstallOffer: false,
        lastUpdateCheck: null, justUpdated: null, appUpdate: { available: false },
        actions,
        ...x,
      };
      const refuse: Record<string, string> = state.__refuse ?? {};
      delete state.__refuse;
      if (state.__noActions) {
        delete state.actions;
        delete state.__noActions;
      }
      w.__pnvMessages = [];
      w.webkit = { messageHandlers: { pnvSettings: { postMessage: async (body: any) => {
        w.__pnvMessages.push(body);
        if (refuse[body.op]) throw new Error(refuse[body.op]);
        switch (body.op) {
          case "get": break;
          case "set": state[body.key] = body.value; break;
          case "versionReport":
            return { text: about, lines: about.split("\n"), details: {
              testBuild: "com.psyneuview.macapp.test", buildCommit: "abc1234",
              otherPsyNeuLinkSources: ["devel", "pypi"],
              runningFrom: "/Applications/PsyNeuView Test.app",
              dataFolder: "~/Library/Application Support/PsyNeuView Test",
              settingsDomain: "com.psyneuview.macapp.test" } };
          case "startupTimesSummary":
            return { summary: "Startup: usually 6.1 s on this Mac (30 starts)" };
          default:
            if ((state.actions ?? []).includes(body.op)) return { op: body.op, started: true };
            throw new Error(`pnvSettings: unknown op '${body.op}'`);
        }
        return JSON.parse(JSON.stringify(state));
      } } } };
    },
    { x: extra, actions: ALL_ACTIONS, about: ABOUT_TEXT },
  );
}

/** Keep what the page copies, without the system clipboard. */
async function catchClipboard(page: Page) {
  await page.addInitScript(() => {
    const w = window as any;
    w.__copied = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (t: string) => void w.__copied.push(t) },
    });
  });
}

const ops = (page: Page) => page.evaluate(() => ((window as any).__pnvMessages as any[]).map((m) => m.op));
const copied = (page: Page) => page.evaluate(() => (window as any).__copied as string[]);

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

async function openSection(page: Page, section: string) {
  await openApp(page);
  await page.getByTestId("settings-button").click();
  await page.getByTestId(`settings-section-${section}`).click();
}

test.describe("Mac ↔ React parity: the PsyNeuView and Help menus (#729)", { tag: "@ci" }, () => {
  test("inside the Mac app: the PsyNeuView menu with versions, and the app's own items", async ({ page }) => {
    await stubMacApp(page);
    await openApp(page);
    await page.getByTestId("app-menu-button").click();
    const app = page.getByTestId("app-menu-list");
    await expect(app.getByRole("menuitem")).toHaveText([
      /^About PsyNeuView/,
      "Check for Updates…",
      /^Settings…\s*⌘,$/,
      /^Tutorials\s*▸$/,
      "Restart PsyNeuView",
      "Restart model engine",
    ]);
    await expect(app.locator('[role="separator"]')).toHaveCount(2);
    const detail = app.getByTestId("app-menu-about-detail");
    await expect(detail).toHaveText(/^app 0\.6\.21, PsyNeuView \S+, PsyNeuLink \S+/);
    await expect(app.getByTestId("app-menu-about")).toHaveAttribute("data-tip", /^About PsyNeuView: app 0\.6\.21, /);
    await shot(page, "01a-app-menu-versions");
    await app.getByTestId("app-menu-check-updates").click();

    await page.getByTestId("help-menu-button").click();
    const help = page.getByTestId("help-menu-list");
    await expect(help.getByRole("menuitem")).toHaveText([
      /^Tutorials\s*▸$/,
      /^Keyboard Shortcuts/,
      "View Logs",
      "Report a Problem…",
    ]);
    await shot(page, "01b-help-menu");
    await help.getByTestId("help-menu-logs").click();
    expect(await ops(page)).toEqual(expect.arrayContaining(["checkNow", "openLogs"]));
  });

  test("the app's menu items reach the page's commands", async ({ page }) => {
    await stubMacApp(page);
    await openApp(page);
    const handles = await page.evaluate(() => (window as any).__pnvMenuHandles);
    expect(handles).toMatchObject({ "pnv:restart-psyneuview": true, "pnv:restart-engine": true, "pnv:open-tutorials": true });
    const send = (event: string) =>
      page.evaluate((e) => {
        const w = window as any;
        (w.__pnvMenuRequests ??= {})[e] = true;
        window.dispatchEvent(new CustomEvent(e));
      }, event);
    // Tutorials: the list opens, in Help while the Tutorials button is hidden (#772).
    await send("pnv:open-tutorials");
    await expect(page.getByTestId("help-menu-list").getByTestId("walkthrough-menu-list")).toBeVisible();
    await closeTutorials(page);
    // Restart model engine: the page's own restart.
    const restarted = page.waitForRequest((r) => r.url().endsWith("/api/engine/restart"));
    await send("pnv:restart-engine");
    await restarted;
    // Restart PsyNeuView: through the page, which asks the app (nothing unsaved here).
    await send("pnv:restart-psyneuview");
    await expect.poll(() => ops(page)).toContain("restartPsyNeuView");
  });

  test("an app from before the parity ops shows none of them", async ({ page }) => {
    await stubMacApp(page, { __noActions: true });
    await openApp(page);
    await page.getByTestId("app-menu-button").click();
    const app = page.getByTestId("app-menu-list");
    await expect(app.getByTestId("app-menu-about")).toBeVisible();
    for (const id of ["restart-psyneuview", "check-updates"]) {
      await expect(app.getByTestId(`app-menu-${id}`), id).toHaveCount(0);
    }
    await page.keyboard.press("Escape");
    await page.getByTestId("help-menu-button").click();
    await expect(page.getByTestId("help-menu-report")).toBeVisible();
    await expect(page.getByTestId("help-menu-logs")).toHaveCount(0);
  });

  test("a refused action says why", async ({ page }) => {
    await stubMacApp(page, { __refuse: { checkNow: "App updates come from GitHub, so PsyNeuView didn't check." } });
    await openApp(page);
    await page.getByTestId("app-menu-button").click();
    await page.getByTestId("app-menu-check-updates").click();
    await expect(page.getByText("App updates come from GitHub, so PsyNeuView didn't check.")).toBeVisible();
  });

  test("in a browser: View Logs shows the server's own lines, and no app items", async ({ page }) => {
    await openApp(page);
    await page.getByTestId("app-menu-button").click();
    const app = page.getByTestId("app-menu-list");
    await expect(app.getByTestId("app-menu-restart-psyneuview")).toHaveCount(0);
    await expect(app.getByTestId("app-menu-check-updates")).toHaveCount(0);
    // The versions, without an app; Settings… without ⌘, (a browser keeps that key).
    await expect(app.getByTestId("app-menu-about-detail")).toHaveText(/^PsyNeuView \S+/);
    await expect(app.getByTestId("app-menu-settings")).toHaveText("Settings…");
    await page.keyboard.press("Escape");
    await page.getByTestId("help-menu-button").click();
    const menu = page.getByTestId("help-menu-list");
    await menu.getByTestId("help-menu-logs").click();
    const log = page.getByTestId("server-log");
    await expect(log).toBeVisible();
    await expect(log.getByTestId("server-log-lines").or(log.getByTestId("server-log-empty"))).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(log).toHaveCount(0);
  });

  test("on a hosted PsyNeuView there is no View Logs", async ({ page }) => {
    await page.route("**/api/settings/info", async (route) => {
      const real = await (await route.fetch()).json();
      return route.fulfill({ json: { ...real, deployment: { mode: "hosted" } } });
    });
    await openApp(page);
    await page.getByTestId("app-menu-button").click();
    await expect(page.getByTestId("app-menu-about-detail")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByTestId("help-menu-button").click();
    await expect(page.getByTestId("help-menu-report")).toBeVisible();
    await expect(page.getByTestId("help-menu-logs")).toHaveCount(0);
  });
});

test.describe("Mac ↔ React parity: one home for About (#729)", { tag: "@ci" }, () => {
  test("the app's About PsyNeuView opens Settings ▸ About", async ({ page }) => {
    await stubMacApp(page);
    await openApp(page);
    // The page tells the app it handles About, so the app needn't show its own.
    expect(await page.evaluate(() => (window as any).__pnvHandlesOpenAbout)).toBe(true);
    await page.evaluate(() => {
      (window as any).__pnvOpenAboutRequested = true;
      window.dispatchEvent(new CustomEvent("pnv:open-about"));
    });
    await expect(page.getByTestId("settings-content-about")).toBeVisible();
    expect(await page.evaluate(() => (window as any).__pnvOpenAboutRequested)).toBe(false);
  });

  test("a request made before the page started is picked up", async ({ page }) => {
    await page.addInitScript(() => ((window as any).__pnvOpenAboutRequested = true));
    await stubMacApp(page);
    await openApp(page);
    await expect(page.getByTestId("settings-content-about")).toBeVisible();
  });

  test("Settings ▸ About has everything the native About has, and Copy versions copies its text", async ({ page }) => {
    await stubMacApp(page);
    await catchClipboard(page);
    await openSection(page, "about");
    await expect(page.getByTestId("about-mac-test-build")).toContainText("com.psyneuview.macapp.test");
    await expect(page.getByTestId("about-mac-startup")).toContainText("usually 6.1 s on this Mac (30 starts)");
    await expect(page.getByTestId("about-mac-other-sources")).toContainText("devel, pypi");
    await expect(page.getByTestId("about-mac-app-path")).toContainText("/Applications/PsyNeuView Test.app");
    await expect(page.getByTestId("about-mac-data-folder")).toContainText("~/Library/Application Support/PsyNeuView Test");
    await page.getByTestId("setting-copy-versions").click();
    await expect(page.getByTestId("copy-versions-done")).toBeVisible();
    expect(await copied(page)).toEqual([ABOUT_TEXT]);
    // Inside the app, Report a Problem gathers the diagnostics.
    await expect(page.getByTestId("setting-copy-diagnostics")).toHaveCount(0);
    await shot(page, "02a-settings-about-startup-and-test-build");
    await page.getByTestId("setting-copy-versions").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot(page, "02b-settings-about-copy-versions");
  });

  test("in a browser: Copy versions and Copy diagnostics, and none of the app's rows", async ({ page }) => {
    await catchClipboard(page);
    await openSection(page, "about");
    for (const id of ["test-build", "startup", "other-sources", "app-path", "data-folder"]) {
      await expect(page.getByTestId(`about-mac-${id}`), id).toHaveCount(0);
    }
    await page.getByTestId("setting-copy-versions").click();
    await expect(page.getByTestId("copy-versions-done")).toBeVisible();
    const [text] = await copied(page);
    expect(text).toMatch(/^PsyNeuView \S+/);
    expect(text).toContain("PsyNeuLink");
    await page.getByTestId("setting-copy-diagnostics").click();
    await expect(page.getByTestId("setting-copy-diagnostics")).toHaveText("Copied");
    const diag = JSON.parse((await copied(page))[1]);
    expect(diag).toHaveProperty("state.app");
  });
});

test.describe("Mac ↔ React parity: Settings actions (#729)", { tag: "@ci" }, () => {
  test("Updates ▸ Check now asks the app", async ({ page }) => {
    await stubMacApp(page);
    await openSection(page, "general");
    const group = page.getByTestId("settings-group-updates");
    await group.getByTestId("setting-check-now").click();
    // What the app finds shows under the button and in the update notice
    // (#739; mac-update-check-result.spec.ts). This stub sends no result.
    await expect(group.getByTestId("setting-check-now")).toHaveText("Check now");
    expect(await ops(page)).toContain("checkNow");
    await shot(page, "03-settings-updates-check-now");
  });

  test("Check now shows the app's reason when it can't check", async ({ page }) => {
    await stubMacApp(page, { __refuse: { checkNow: "GitHub is turned off." } });
    await openSection(page, "general");
    await page.getByTestId("setting-check-now").click();
    await expect(page.getByTestId("check-now-message")).toHaveText("GitHub is turned off.");
  });

  test("Problem reports ▸ Start a report… opens the app's Report a Problem", async ({ page }) => {
    await stubMacApp(page);
    await openSection(page, "reports");
    await page.getByTestId("setting-start-report").click();
    expect(await ops(page)).toContain("startReport");
    await shot(page, "05-problem-reports-start-a-report");
  });

  test("Developer tools need developer mode, and run the app's items", async ({ page }) => {
    await stubMacApp(page, {
      install: { running: "Your checkout", choice: "checkout", checkoutPath: "/code/PsyNeuView",
        includedVersion: "0.6.28", recentCheckouts: ["/code/PsyNeuView"] },
    });
    await openSection(page, "developer");
    const tools = page.getByTestId("settings-group-developer-tools");
    const dev = {
      "setting-dev-switch-branch": "switchBranch",
      "setting-dev-pull-now": "pullCheckout",
      "setting-dev-self-check": "runSelfCheck",
      "setting-dev-api-docs": "openAPIDocs",
      "setting-dev-copy-backend-url": "copyBackendURL",
      "setting-dev-reveal-repo": "revealRepo",
      "setting-dev-open-in-editor": "openRepoInEditor",
      "setting-dev-copy-diagnostics": "copyDiagnostics",
    };
    // Off: disabled, saying why.
    for (const id of Object.keys(dev)) {
      await expect(tools.getByTestId(id), id).toBeDisabled();
      await expect(tools.getByTestId(id), id).toHaveAttribute("data-tip", /Turn on developer mode/);
    }
    // Re-run setup… is for everyone.
    await tools.getByTestId("setting-rerun-setup").click();
    expect(await ops(page)).toContain("runSetupWizard");

    await page.getByTestId("setting-developer-mode").check();
    // Every new control meets the 24 px target floor.
    for (const id of [...Object.keys(dev), "setting-rerun-setup"]) {
      const box = await tools.getByTestId(id).boundingBox();
      expect(box!.height, id).toBeGreaterThanOrEqual(24);
    }
    for (const [id, op] of Object.entries(dev)) {
      await tools.getByTestId(id).click();
      expect(await ops(page), id).toContain(op);
    }
    await tools.scrollIntoViewIfNeeded();
    await shot(page, "06-developer-tools");
  });

  test("Switch branch and Pull now are only for a checkout", async ({ page }) => {
    await stubMacApp(page, { developerMode: true });
    await openSection(page, "developer");
    const tools = page.getByTestId("settings-group-developer-tools");
    await expect(tools.getByTestId("setting-dev-self-check")).toBeVisible();
    await expect(tools.getByTestId("setting-dev-switch-branch")).toHaveCount(0);
    await expect(tools.getByTestId("setting-dev-pull-now")).toHaveCount(0);
  });

  test("in a browser: only the two tools a browser can do, and no app actions", async ({ page }) => {
    await catchClipboard(page);
    await openSection(page, "developer");
    const tools = page.getByTestId("settings-group-developer-tools");
    await expect(tools.locator("button[data-testid^='setting-']")).toHaveCount(2);
    await page.getByTestId("setting-developer-mode").check();
    await tools.getByTestId("setting-dev-copy-backend-url").click();
    expect(await copied(page)).toEqual([new URL(page.url()).origin]);
    await expect(page.getByTestId("setting-rerun-setup")).toHaveCount(0);

    await page.getByTestId("settings-section-general").click();
    await expect(page.getByTestId("setting-check-now")).toHaveCount(0);
    // Problem reports is the app's section: not listed in a browser.
    await expect(page.getByTestId("settings-section-reports")).toHaveCount(0);
  });
});

// ─── Restart PsyNeuView never loses unsaved edits ────────────────────────────

const BASE = readFileSync(fixturePath("two_mech_projection"), "utf8");
const EDITED = BASE + "# an unsaved note\n";

function scratchModel(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "restart729-"));
  const file = path.join(dir, "restart_model.py");
  writeFileSync(file, BASE);
  return file;
}

async function openModel(page: Page, model: string) {
  await openApp(page);
  await page.getByTestId("open-menu").click();
  await page.getByTestId("open-menu-open-from-path").click();
  const prompt = page.locator('input[placeholder*="/path/to/model.py"]');
  await prompt.fill(model);
  await prompt.press("Enter");
  await page.getByRole("button", { name: /^Skip$/ }).click({ timeout: 5000 }).catch(() => {});
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });
}

async function editBuffer(page: Page) {
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(EDITED);
  await expect(page.getByTestId("unsaved-dot")).toBeVisible();
}

/** Versions on or off, as the server would say, without changing the server's setting. */
async function versions(page: Page, enabled: boolean) {
  const kept: unknown[] = [];
  await page.route("**/api/settings/checkpoints", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const real = await (await route.fetch()).json();
    return route.fulfill({ json: { ...real, available: true, enabled, asked: true } });
  });
  await page.route("**/api/checkpoints", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    kept.push(route.request().postDataJSON());
    return route.fulfill({ json: { created: true, checkpoint: { id: "c1", reason: "closing" } } });
  });
  return kept;
}

async function restart(page: Page) {
  await page.getByTestId("app-menu-button").click();
  await page.getByTestId("app-menu-restart-psyneuview").click();
}

mutatingTest.describe("Mac ↔ React parity: Restart PsyNeuView (#729)", { tag: "@ci" }, () => {
  mutatingTest("with nothing unsaved it restarts at once", async ({ page }) => {
    await stubMacApp(page);
    await openApp(page);
    await restart(page);
    await expect.poll(() => ops(page)).toContain("restartPsyNeuView");
    await expect(page.getByTestId("restart-psyneuview")).toHaveCount(0);
  });

  mutatingTest("with unsaved changes it asks: Cancel and Escape keep them, Don't save restarts", async ({ page }) => {
    mutatingTest.setTimeout(180_000);
    await stubMacApp(page);
    await versions(page, false);
    await openModel(page, scratchModel());
    await editBuffer(page);

    await restart(page);
    const dialog = page.getByTestId("restart-psyneuview");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("restart-psyneuview-explain")).toContainText("restart_model.py");
    await shot(page, "04-restart-psyneuview-prompt");
    await dialog.getByTestId("restart-psyneuview-cancel").click();
    await expect(dialog).toHaveCount(0);
    await restart(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    expect(await ops(page)).not.toContain("restartPsyNeuView");
    await expect(page.getByTestId("unsaved-dot")).toBeVisible();

    await restart(page);
    await dialog.getByTestId("restart-psyneuview-dont-save").click();
    await expect.poll(() => ops(page)).toContain("restartPsyNeuView");
  });

  mutatingTest("Save writes the file first, then restarts", async ({ page }) => {
    mutatingTest.setTimeout(180_000);
    await stubMacApp(page);
    await versions(page, false);
    const model = scratchModel();
    await openModel(page, model);
    await editBuffer(page);
    await restart(page);
    await page.getByTestId("restart-psyneuview-save").click();
    await expect.poll(() => ops(page), { timeout: 30_000 }).toContain("restartPsyNeuView");
    expect(readFileSync(model, "utf8")).toBe(EDITED);
  });

  mutatingTest("with Versions on it keeps the changes as a version and asks nothing", async ({ page }) => {
    mutatingTest.setTimeout(180_000);
    await stubMacApp(page);
    const kept = await versions(page, true);
    const model = scratchModel();
    await openModel(page, model);
    await editBuffer(page);
    await restart(page);
    await expect.poll(() => ops(page)).toContain("restartPsyNeuView");
    await expect(page.getByTestId("restart-psyneuview")).toHaveCount(0);
    expect(kept.some((k: any) => k.reason === "closing" && k.source === EDITED)).toBe(true);
    // The file itself is untouched: the version holds the changes.
    expect(readFileSync(model, "utf8")).toBe(BASE);
  });
});
