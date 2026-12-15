/**
 * Check for Updates' result shows in the page's update notice (#739,
 * PsyNeuView-MacApp#120), not in the app's own window or an alert.
 *
 * PsyNeuView ▸ Check for Updates… and Settings ▸ General ▸ Updates ▸ Check
 * now ask the app (the bridge's `checkNow`); the app answers with window
 * events, `pnv:app-update-check`: "Checking…" first, then "You're up to date
 * (0.6.21-rc4)", "Found 0.6.21-rc6:" with Restart to update to 0.6.21-rc6
 * (or Install and restart, or "downloading…"), or what went wrong in plain
 * words. The page marks itself as showing them (`__pnvHandlesUpdateCheck`),
 * so the app keeps its own alert only for a page that doesn't.
 *
 * The app's pnvSettings bridge is stubbed, as in mac-react-parity.spec.ts;
 * `send(page, detail)` plays the app's next event.
 */
import { readOnlyTest as test, expect } from "./test-base";
import path from "path";

type Page = import("@playwright/test").Page;

const RUNNING = "0.6.21-rc4";

/** The app's bridge. `checkNow` answers like the app: "Checking…" at once. */
async function stubMacApp(page: Page, extra: Record<string, unknown> = {}) {
  await page.addInitScript(
    ({ x, running }) => {
      const w = window as any;
      const state: any = {
        install: { running: "PsyNeuView 0.6.28, included with this app", choice: "bundled",
          checkoutPath: null, includedVersion: "0.6.28", recentCheckouts: [] },
        app: { name: "PsyNeuView", version: running, build: running, builtAt: null },
        autoRestart: false, launchAtLogin: false, developerMode: false,
        reportSendWith: "ask", reportSendTo: "", reportSendToDefault: "contact@example.org",
        autoInstallUpdates: true, checkForUpdates: true, autoInstallOffer: false,
        lastUpdateCheck: null, justUpdated: null, appUpdate: { available: false },
        actions: ["checkNow", "restartPsyNeuView", "openLogs", "startReport"],
        ...x,
      };
      const refuse: Record<string, string> = state.__refuse ?? {};
      delete state.__refuse;
      // What the app's script does: keep the result, send the event, and say
      // whether the page took it.
      w.__send = (detail: any) => {
        w.__pnvUpdateCheck = detail;
        window.dispatchEvent(new CustomEvent("pnv:app-update-check", { detail }));
        return !!w.__pnvHandlesUpdateCheck;
      };
      w.__handled = [];
      w.__pnvMessages = [];
      w.webkit = { messageHandlers: { pnvSettings: { postMessage: async (body: any) => {
        w.__pnvMessages.push(body);
        if (refuse[body.op]) throw new Error(refuse[body.op]);
        switch (body.op) {
          case "get": break;
          case "set": state[body.key] = body.value; break;
          case "checkNow":
            // The app runs the action after it replies.
            setTimeout(() => w.__handled.push(w.__send({ state: "checking", running })), 0);
            return { op: "checkNow", started: true };
          case "installAndRelaunch":
          case "installUpdate":
            break;
          default:
            if ((state.actions ?? []).includes(body.op)) return { op: body.op, started: true };
            throw new Error(`pnvSettings: unknown op '${body.op}'`);
        }
        return JSON.parse(JSON.stringify(state));
      } } } };
    },
    { x: extra, running: RUNNING },
  );
}

const send = (page: Page, detail: Record<string, unknown>) =>
  page.evaluate((d) => (window as any).__send(d), detail);
const ops = (page: Page) => page.evaluate(() => ((window as any).__pnvMessages as any[]).map((m) => m.op));
const notice = (page: Page) => page.getByTestId("app-update-notice");
const text = (page: Page) => page.getByTestId("app-update-text");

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

/** PsyNeuView ▸ Check for Updates…, and the app's "Checking…". */
async function checkFromMenu(page: Page) {
  await page.getByTestId("app-menu-button").click();
  await page.getByTestId("app-menu-check-updates").click();
  await expect(notice(page)).toHaveAttribute("data-kind", "check-checking");
  await expect(text(page)).toHaveText("Checking…");
}

test.describe("Check for Updates' result in the update notice (#739)", { tag: "@ci" }, () => {
  test("Checking…, then You're up to date, which goes away on OK", async ({ page }) => {
    await stubMacApp(page);
    await openApp(page);
    await checkFromMenu(page);
    // The app learns the page took it, so no native alert opens.
    expect(await page.evaluate(() => (window as any).__handled)).toEqual([true]);
    await expect(page.getByTestId("app-update-checking-ring")).toBeVisible();
    await expect(text(page)).toHaveAttribute("data-tip", "Looking for a new version of the PsyNeuView app");
    await shot(page, "01-checking");

    await send(page, { state: "upToDate", running: RUNNING });
    await expect(notice(page)).toHaveAttribute("data-kind", "check-upToDate");
    await expect(text(page)).toHaveText("You're up to date (0.6.21-rc4)");
    await shot(page, "02-up-to-date");
    await page.getByTestId("app-update-check-ok").click();
    await expect(notice(page)).toHaveCount(0);
  });

  test("Found X: Restart to update to X, once it has downloaded", async ({ page }) => {
    await stubMacApp(page);
    await openApp(page);
    await checkFromMenu(page);
    // Automatic install is on: it downloads first, then is ready.
    await send(page, { state: "found", version: "0.6.21-rc6", readyToInstall: false, running: RUNNING });
    await expect(text(page)).toHaveText("Found 0.6.21-rc6: downloading…");
    await expect(page.getByTestId("app-update-restart")).toHaveCount(0);
    await shot(page, "03-found-downloading");

    await send(page, { state: "found", version: "0.6.21-rc6", readyToInstall: true, running: RUNNING });
    await expect(text(page)).toHaveText("Found 0.6.21-rc6:");
    const restart = page.getByTestId("app-update-restart");
    await expect(restart).toHaveText("Restart to update to 0.6.21-rc6");
    await shot(page, "04-found-ready");
    await restart.click();
    expect(await ops(page)).toContain("installAndRelaunch");
  });

  test("an update already waiting: the app's own words in the tooltip", async ({ page }) => {
    await stubMacApp(page);
    await openApp(page);
    await checkFromMenu(page);
    await send(page, {
      state: "found", version: "0.6.21-rc5", readyToInstall: true, running: RUNNING,
      message: "PsyNeuView 0.6.21-rc5 is the newest version. It's downloaded and installs when you quit.",
    });
    await expect(text(page)).toHaveText("Found 0.6.21-rc5:");
    await expect(text(page)).toHaveAttribute("data-tip", /0\.6\.21-rc5 is the newest version/);
    await expect(page.getByTestId("app-update-restart")).toHaveText("Restart to update to 0.6.21-rc5");
  });

  test("with automatic install off, Found X offers Install and restart", async ({ page }) => {
    await stubMacApp(page, { autoInstallUpdates: false });
    await openApp(page);
    await checkFromMenu(page);
    await send(page, { state: "found", version: "0.6.21-rc6", running: RUNNING });
    await expect(text(page)).toHaveText("Found 0.6.21-rc6:");
    await page.getByTestId("app-update-install").click();
    expect(await ops(page)).toContain("installUpdate");
    await expect(notice(page)).toHaveCount(0);
  });

  test("an error, in plain words; GitHub off offers Settings", async ({ page }) => {
    await stubMacApp(page);
    await openApp(page);
    await checkFromMenu(page);
    const offline = "PsyNeuView couldn't reach the update list. Check your internet connection, then try again.";
    await send(page, { state: "error", message: offline, running: RUNNING });
    await expect(notice(page)).toHaveAttribute("data-kind", "check-error");
    await expect(text(page)).toHaveText(offline);
    await expect(text(page)).toHaveAttribute("data-tip", offline);
    await shot(page, "05-error-offline");
    await expect(page.getByTestId("app-update-open-settings")).toHaveCount(0);

    await send(page, {
      state: "error", opensSettings: true, running: RUNNING,
      message: "App updates come from GitHub, so PsyNeuView didn't check. GitHub is turned off.",
    });
    await page.getByTestId("app-update-open-settings").click();
    await expect(page.getByTestId("settings-group-updates")).toBeVisible();
    await expect(notice(page)).toHaveCount(0);
  });

  test("a refused check says why in the notice", async ({ page }) => {
    await stubMacApp(page, { __refuse: { checkNow: "The PsyNeuView server isn't running." } });
    await openApp(page);
    await page.getByTestId("app-menu-button").click();
    await page.getByTestId("app-menu-check-updates").click();
    await expect(text(page)).toHaveText("The PsyNeuView server isn't running.");
  });

  test("Settings ▸ Updates ▸ Check now: Checking…, then the result under it", async ({ page }) => {
    await stubMacApp(page);
    await openApp(page);
    await page.getByTestId("settings-button").click();
    await page.getByTestId("settings-section-general").click();
    const group = page.getByTestId("settings-group-updates");
    const button = group.getByTestId("setting-check-now");
    await button.click();
    await expect(button).toHaveText("Checking…");
    await expect(button).toBeDisabled();
    await shot(page, "06-settings-checking");
    await send(page, { state: "upToDate", running: RUNNING });
    await expect(button).toHaveText("Check now");
    await expect(group.getByTestId("check-now-message")).toHaveText("You're up to date (0.6.21-rc4).");
    await shot(page, "07-settings-up-to-date");
  });

  test("a result sent while the page was starting shows once it has loaded", async ({ page }) => {
    await stubMacApp(page);
    await page.addInitScript(() => {
      (window as any).__pnvUpdateCheck = { state: "upToDate", running: "0.6.21-rc4" };
    });
    await openApp(page);
    await expect(text(page)).toHaveText("You're up to date (0.6.21-rc4)");
  });

  test("Reduce motion stills the ring; the buttons keep a 24 px target", async ({ page }) => {
    await stubMacApp(page);
    await openApp(page);
    await checkFromMenu(page);
    const ring = page.getByTestId("app-update-checking-ring");
    await expect.poll(() => ring.evaluate((el) => getComputedStyle(el).animationName)).not.toBe("none");
    await page.evaluate(() => document.documentElement.classList.add("pnv-reduce-motion"));
    await expect.poll(() => ring.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");

    await send(page, { state: "found", version: "0.6.21-rc6", readyToInstall: true, running: RUNNING });
    for (const id of ["app-update-restart", "app-update-check-ok"]) {
      const floor = await page.getByTestId(id).evaluate((el) => {
        const b = getComputedStyle(el, "::before");
        return [parseFloat(b.minWidth), parseFloat(b.minHeight)];
      });
      expect(floor, id).toEqual([24, 24]);
    }
  });

  test("in a browser: no app, no result, and the page doesn't claim the event", async ({ page }) => {
    await openApp(page);
    expect(await page.evaluate(() => (window as any).__pnvHandlesUpdateCheck)).toBeFalsy();
    await expect(page.getByTestId("app-menu-check-updates")).toHaveCount(0);
  });
});
