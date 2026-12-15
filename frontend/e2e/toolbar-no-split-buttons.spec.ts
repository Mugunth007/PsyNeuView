/**
 * Toolbar buttons never break onto two lines (#6).
 *
 * In a narrow window the toolbar used to squeeze its buttons until their text
 * wrapped inside them: "Open" on one line and its ▾ on the next. Every control
 * in the toolbar row is now kept on one line; when the row runs out of room,
 * whole controls move to a second row instead.
 *
 * The model title is the one control with two lines by design (#422): the
 * label, then the file name and source tag. It may have two, never more, and
 * stays within the row's height.
 *
 * Nor is a short title shortened, or a badge beside it cut: when the row is
 * too narrow, the title and its badges move down whole (#712).
 *
 * Nor do the diary's Recording pill (#616) and the Mac app's update notice
 * (#739, PsyNeuView-MacApp#130), which can both be showing, cover each other or
 * anything else, or run off the edge: with the tags beside the model's name off
 * or on (#599), an edit not saved, and the notice at its longest.
 *
 * "One line" is measured, not assumed: the text inside each control is laid
 * out as line boxes, and all of them must share one top.
 */
import { mutatingTest as test, expect } from "./test-base";
import { readFileSync, writeFileSync, mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { fixturePath } from "./fixtures";
import { showModelTags } from "./modelTags";

type Page = import("@playwright/test").Page;

async function openScratchModel(page: Page) {
  const dir = mkdtempSync(path.join(tmpdir(), "toolbar6-"));
  const file = path.join(dir, "two_mech_projection.py");
  writeFileSync(file, readFileSync(fixturePath("two_mech_projection"), "utf8"));
  await page.goto("/");
  await page.getByTestId("open-menu").click();
  await page.getByTestId("open-menu-open-from-path").click();
  const prompt = page.locator('input[placeholder*="/path/to/model.py"]');
  await prompt.fill(file);
  await prompt.press("Enter");
  await page.getByRole("button", { name: /^Skip$/ }).click({ timeout: 5000 }).catch(() => {});
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });
}

/** Each visible toolbar control's label, height and number of text lines. */
async function measure(page: Page) {
  return page.getByTestId("app-toolbar").evaluate((bar) => {
    const out: { label: string; height: number; lines: number; maxLines: number }[] = [];
    for (const el of Array.from(bar.querySelectorAll("button, select, strong"))) {
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      // Skip anything inside an open menu or popover; only the row itself counts.
      if (el.closest('[role="menu"], [role="dialog"], [role="listbox"]')) continue;
      // Text lines: boxes whose tops are within 4 px are one line. (Rounding
      // each top to a 4 px step split one line in two when its parts sat
      // 1 px apart across a step.) Text in a visually hidden 1 px box isn't
      // a line: a compact badge keeps its full words there for the
      // accessible name (badgeChip.ts).
      const rects: DOMRect[] = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const box = n.parentElement?.getBoundingClientRect();
        if (n.parentElement !== el && box && box.width <= 1 && box.height <= 1) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        rects.push(...Array.from(range.getClientRects()));
      }
      const tops = rects
        .filter((r) => r.width > 0 && r.height > 0)
        .map((r) => r.top)
        .sort((a, b) => a - b);
      let lines = 0;
      let last = -Infinity;
      for (const t of tops) {
        if (t - last > 4) lines += 1;
        last = t;
      }
      out.push({
        label: (el.textContent || "").trim().slice(0, 30),
        height: Math.round(box.height),
        lines,
        // The model title is two lines by design (#422): label, then file and tag.
        maxLines: el.getAttribute("data-testid") === "model-title" ? 2 : 1,
      });
    }
    return out;
  });
}

test.describe("Toolbar buttons stay on one line", { tag: "@ci" }, () => {
  // As it is by default, and with the tags beside the model's name on (#599).
  for (const tags of [false, true]) for (const width of [1440, 900, 760]) {
    test(`at ${width} px wide${tags ? ", with the model's tags shown" : ""}, no toolbar control breaks onto two lines`, async ({ page }) => {
      if (tags) await showModelTags(page);
      await page.setViewportSize({ width, height: 800 });
      await openScratchModel(page);
      const controls = await measure(page);
      console.log(`toolbar @${width}: ${JSON.stringify(controls)}`);
      expect(controls.length).toBeGreaterThan(5);
      const split = controls.filter((c) => c.lines > c.maxLines);
      expect(split, `split controls: ${JSON.stringify(split)}`).toEqual([]);
      // And the two-line title fits the toolbar's row: no taller than the buttons.
      const title = await page.getByTestId("model-title").boundingBox();
      const open = await page.getByTestId("open-menu").boundingBox();
      expect(title!.height).toBeLessThanOrEqual(Math.max(open!.height, 28));
      // A short title is never cut, and its badge isn't cut mid-word: when the
      // row is too narrow, the title and badges move down whole beside Help
      // (#712; at 760 px the menu bar once kept them on the first row, the
      // title shortened and "Standard" cut to "Standa").
      const badges = await page.getByTestId("model-badges").evaluate((b) => ({ scroll: b.scrollWidth, client: b.clientWidth }));
      expect(badges.scroll, `badges cut: ${JSON.stringify(badges)}`).toBeLessThanOrEqual(badges.client + 1);
      await expect(page.getByTestId("model-title-label")).toHaveText("two_mech_projection.py");
    });
  }

  for (const tags of [false, true]) for (const width of [900, 760]) {
    test(`at ${width} px wide${tags ? ", with the model's tags shown" : ""}, the Recording pill and the update notice share the toolbar`, async ({ page }) => {
      if (tags) await showModelTags(page);
      await page.setViewportSize({ width, height: 800 });
      // The Mac app's settings bridge, with nothing waiting until it says so.
      await page.addInitScript(() => {
        (window as any).webkit = { messageHandlers: { pnvSettings: { postMessage: async () => ({
          install: { running: "PsyNeuView 0.6.28", choice: "bundled", checkoutPath: null, includedVersion: "0.6.28", recentCheckouts: [] },
          developerMode: false, appUpdate: { available: false }, actions: ["checkNow"],
        }) } } };
      });
      expect((await page.request.post("/api/diary/start", { data: { title: "Narrow window" } })).ok()).toBe(true);
      try {
        const updateFound = () => page.evaluate(() => window.dispatchEvent(new CustomEvent("pnv:app-update-check", {
          detail: { state: "found", running: "0.6.22-rc1", version: "0.6.22-rc2", readyToInstall: true },
        })));
        // Every control in the row, and the pairs that overlap or leave the window.
        const crowding = () => page.evaluate((w) => {
          const all = Array.from(document.querySelectorAll(
            '[data-testid="app-toolbar"] button, [data-testid="app-toolbar"] select, [data-testid="app-update-notice"], [data-testid="app-update-notice"] button',
          )).filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 1 && r.height > 1 && !el.closest('[role="menu"], [role="dialog"], [role="listbox"]');
          });
          const name = (el: Element) => (el as HTMLElement).dataset.testid ?? (el.textContent ?? "").trim().slice(0, 30);
          const out: string[] = [];
          all.forEach((a, i) => {
            const p = a.getBoundingClientRect();
            if (p.left < -0.5 || p.right > w + 0.5) out.push(`${name(a)} runs off the window`);
            for (const b of all.slice(i + 1)) {
              if (a.contains(b) || b.contains(a)) continue;
              const q = b.getBoundingClientRect();
              if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1) {
                out.push(`${name(a)} and ${name(b)} overlap`);
              }
            }
          });
          return out;
        }, width);
        const pill = page.getByTestId("diary-pill");
        const notice = page.getByTestId("app-update-notice");

        // No model open: the notice is in the toolbar, with the pill.
        await page.goto("/");
        await expect(pill).toBeVisible();
        await updateFound();
        await expect(notice).toHaveAttribute("data-place", "toolbar");
        await expect(page.getByTestId("app-update-restart")).toHaveText("Restart to update to 0.6.22-rc2");
        if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, `toolbar-pill-notice-${width}${tags ? "-tags" : ""}.png`) });
        expect((await measure(page)).filter((c) => c.lines > c.maxLines)).toEqual([]);
        expect(await crowding()).toEqual([]);

        // A model open: the notice is in the bar under it, the title still whole.
        await openScratchModel(page);
        await expect(pill).toBeVisible();
        await updateFound();
        await expect(notice).toHaveAttribute("data-place", "bar");
        if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, `toolbar-pill-notice-model-${width}${tags ? "-tags" : ""}.png`) });
        const fits = async () => {
          expect((await measure(page)).filter((c) => c.lines > c.maxLines)).toEqual([]);
          expect(await crowding()).toEqual([]);
          await expect(page.getByTestId("model-title-label")).toHaveText("two_mech_projection.py");
          const badges = await page.getByTestId("model-badges").evaluate((b) => ({ scroll: b.scrollWidth, client: b.clientWidth }));
          expect(badges.scroll, `badges cut: ${JSON.stringify(badges)}`).toBeLessThanOrEqual(badges.client + 1);
        };
        await fits();

        // An edit not saved, and the update's download waited for on a slow connection.
        await page.locator(".cm-content").click();
        await page.keyboard.insertText("# ");
        await expect(page.getByTestId("unsaved-dot")).toBeVisible();
        await page.evaluate(() => window.dispatchEvent(new CustomEvent("pnv:app-update-progress", { detail: {
          state: "downloading", version: "0.6.22-rc2", percent: 40, slow: true, minutesLeft: 12, stalled: false,
          restartWhenReady: true, message: null, startedOver: false,
        } })));
        await expect(page.getByTestId("app-update-text")).toContainText("Slow connection");
        await expect(page.getByTestId("app-update-cancelRestart")).toBeVisible();
        if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, `toolbar-pill-progress-model-${width}${tags ? "-tags" : ""}.png`) });
        await fits();
      } finally {
        // Never leave a session recording for the next spec.
        await page.request.post("/api/diary/stop");
      }
    });
  }
});
