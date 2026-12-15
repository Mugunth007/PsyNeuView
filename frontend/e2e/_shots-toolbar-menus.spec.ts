import { mutatingTest as test, expect, showTutorialsButton, showSaveButton } from "./test-base";
import type { Page } from "@playwright/test";
import path from "path";
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { fixturePath } from "./fixtures";

// Review pictures and measurements of the top toolbar row and its menus (#712).
// Works on the toolbar before and after the File / Edit / View reorganisation,
// so the same run makes both halves of a before/after sheet.
//
// Run: TOOLBAR_SHOTS=<folder> npx playwright test e2e/_shots-toolbar-menus.spec.ts --workers=1
//
// Not in CI: pictures only: it writes screenshots and a measurements file for a person to compare, with no assertions about the app.

const OUT = process.env.TOOLBAR_SHOTS;

async function openFromPath(page: Page, model: string) {
  await page.getByTestId("open-menu").click();
  await page.getByTestId("open-menu-open-from-path").click();
  const prompt = page.locator('input[placeholder*="/path/to/model.py"]');
  await prompt.fill(model);
  await prompt.press("Enter");
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });
}

/** Every top-level control in the row: its box and font size. */
async function measureRow(page: Page) {
  return page.evaluate(() => {
    const bar = document.querySelector('[data-testid="app-toolbar"]') as HTMLElement;
    const box = bar.getBoundingClientRect();
    const controls = Array.from(bar.querySelectorAll<HTMLElement>("button, select, strong"))
      .filter((el) => {
        // Top-level only: not inside an open menu.
        if (el.closest('[role="menu"], [role="dialog"]')) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      })
      .map((el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return {
          id: el.getAttribute("data-testid") ?? el.textContent?.trim().slice(0, 24),
          top: Math.round(r.top * 10) / 10,
          height: Math.round(r.height * 10) / 10,
          width: Math.round(r.width * 10) / 10,
          centreY: Math.round((r.top + r.height / 2) * 10) / 10,
          fontSize: cs.fontSize,
        };
      });
    return { rowHeight: box.height, rowTop: box.top, controls };
  });
}

test("toolbar row and menus, for review", async ({ page }) => {
  test.skip(!OUT, "review pictures — set TOOLBAR_SHOTS=<folder> to run");
  const out = OUT as string;
  mkdirSync(out, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  // Hidden by default since #772; pictured here with the rest of the row.
  await showTutorialsButton(page);
  await showSaveButton(page);
  await page.goto("/");
  const dir = mkdtempSync(path.join(tmpdir(), "pnv-712-"));
  const model = path.join(dir, "two_mech_toolbar.py");
  copyFileSync(fixturePath("two_mech_projection"), model);
  await openFromPath(page, model);
  // Something to undo, so the counter on ↩ shows.
  await page.mouse.move(5, 5);

  const after = (await page.getByTestId("edit-menu-button").count()) > 0;
  const tag = after ? "after" : "before";
  let n = 0;
  const shot = async (name: string, height = 640) => {
    n += 1;
    await page.mouse.move(1430, 890); // no tooltip in the picture
    await page.screenshot({
      path: path.join(out, `${tag}-${String(n).padStart(2, "0")}-${name}.png`),
      clip: { x: 0, y: 0, width: 1440, height },
    });
  };
  const toolbarShot = async () => {
    n += 1;
    await page.getByTestId("app-toolbar").screenshot({
      path: path.join(out, `${tag}-${String(n).padStart(2, "0")}-row.png`),
    });
  };
  const close = async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  };

  writeFileSync(path.join(out, `${tag}-measurements.json`), JSON.stringify(await measureRow(page), null, 2));
  await toolbarShot();

  if (!after) {
    await page.getByTestId("open-menu").click();
    await shot("open-menu");
    await close();
    await page.getByTestId("layout-menu-button").click();
    await shot("layout-menu");
    await close();
    await page.getByTestId("walkthrough-menu").click();
    await shot("tutorials-menu");
    await close();
    await page.getByTestId("history-button").click();
    await shot("history-panel");
    await close();
    await page.getByTestId("help-menu-button").click();
    await shot("help-menu");
    await close();
    await page.getByTestId("app-menu-button").click();
    await shot("app-menu");
    await close();
    return;
  }

  // File, and each of its submenus.
  await page.getByTestId("open-menu").click();
  await shot("file-menu");
  await page.getByTestId("file-menu-open").hover();
  await expect(page.getByTestId("file-menu-open-list")).toBeVisible();
  await shot("file-open-submenu", 760);
  await page.getByTestId("file-menu-recent").hover();
  await expect(page.getByTestId("file-menu-recent-list")).toBeVisible();
  await shot("file-open-recent-submenu");
  await page.getByTestId("file-menu-import").hover();
  await expect(page.getByTestId("file-menu-import-list")).toBeVisible();
  await shot("file-import-submenu");
  // Hover-switching along the bar.
  await page.getByTestId("edit-menu-button").hover();
  await expect(page.getByTestId("edit-menu-list")).toBeVisible();
  await shot("edit-menu");
  await page.getByTestId("layout-menu-button").hover();
  await expect(page.getByTestId("layout-menu-list")).toBeVisible();
  await shot("view-menu");
  await page.getByTestId("view-menu-layouts").hover();
  await expect(page.getByTestId("view-menu-layouts-list")).toBeVisible();
  await shot("view-layouts-submenu");
  await page.getByTestId("walkthrough-menu").hover();
  await expect(page.getByTestId("walkthrough-menu-list")).toBeVisible();
  await shot("tutorials-menu");
  await close();
  await page.getByTestId("edit-menu-button").click();
  await page.getByTestId("history-button").click();
  await expect(page.getByTestId("history-panel")).toBeVisible();
  await shot("history-panel");
  await close();
  await page.getByTestId("help-menu-button").click();
  await shot("help-menu");
  await close();
  // The PsyNeuView app menu (#729).
  await page.getByTestId("app-menu-button").click();
  await shot("app-menu");
  await close();
});
