/**
 * A menu someone opens is never covered by the walkthrough's ring.
 *
 * In 0.6.6 the Tutorials menu opened under the pulsing ring round the code
 * editor (step 2 of First Steps part 1). The ring layer is click-through, so
 * the test makes it hit-testable for a moment and asks what is on top at
 * each menu item: it must be the menu, not the ring. The same for the menu
 * bar's File, Edit and View menus and their submenus (#712).
 */
import { mutatingTest as test, expect, showTutorialsButton } from "./test-base";

type Page = import("@playwright/test").Page;

/** The items of the open list `listId` that the walkthrough's ring layer covers. */
async function itemsUnderRing(page: Page, listId: string): Promise<string[]> {
  return page.evaluate((listId) => {
    const overlay = document.querySelector('[data-testid="tour-overlay"]') as HTMLElement;
    const ring = document.querySelector('[data-testid="tour-highlight"]') as HTMLElement;
    // Put back what they had after: the overlay's own style is
    // pointer-events none, and clearing it would leave the page under a
    // layer that takes every click (the next menu's button then can't be
    // pressed).
    const was = [overlay.style.pointerEvents, ring.style.pointerEvents];
    overlay.style.pointerEvents = "auto";
    ring.style.pointerEvents = "auto";
    const list = document.querySelector(`[data-testid="${listId}"]`) as HTMLElement;
    const box = list.getBoundingClientRect();
    const items = Array.from(list.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"], button'));
    const bad: string[] = [];
    for (const it of items) {
      const r = it.getBoundingClientRect();
      if (!r.width) continue;
      // Only items shown: one scrolled past the menu's own edge isn't drawn.
      // The edge itself is outside: an item cut in half there has its
      // middle on the menu's last row of pixels, where the page hit-tests
      // whatever lies below the menu.
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      if (y < box.top || y >= box.bottom || y >= window.innerHeight) continue;
      const top = document.elementFromPoint(x, y);
      if (top && overlay.contains(top)) bad.push((it.textContent ?? "").trim().slice(0, 40));
    }
    [overlay.style.pointerEvents, ring.style.pointerEvents] = was;
    return bad;
  }, listId);
}

test("the Tutorials, File, Edit and View menus and their submenus open above the walkthrough ring", { tag: "@ci" }, async ({ page }) => {
  await showTutorialsButton(page); // hidden by default (#772)
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?tour=orientation-window");
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("tour-next").click(); // step 2 rings the code editor, under the menus
  await expect(page.getByTestId("tour-bar")).toContainText("step 2 of");
  await expect(page.getByTestId("tour-highlight")).toBeVisible();

  for (const [button, list, submenus] of [
    ["walkthrough-menu", "walkthrough-menu-list", []],
    // The menu bar (#712): File, Edit and View, and their submenus.
    ["open-menu", "open-menu-list", ["file-menu-open", "file-menu-recent", "file-menu-import"]],
    ["edit-menu-button", "edit-menu-list", []],
    ["layout-menu-button", "layout-menu-list", ["view-menu-layouts"]],
    // The tutorials list in the PsyNeuView and Help menus (#772).
    ["app-menu-button", "app-menu-list", ["app-menu-tutorials"]],
    ["help-menu-button", "help-menu-list", ["help-menu-tutorials"]],
  ] as const) {
    // Every one is there: a missing button would skip its menu unseen, as
    // the old Layout id did before #712.
    const btn = page.getByTestId(button);
    await expect(btn).toBeVisible();
    await btn.click();
    await expect(page.getByTestId(list)).toBeVisible();
    expect(await itemsUnderRing(page, list), `${button}: items under the walkthrough ring`).toEqual([]);
    for (const sub of submenus) {
      const subList = sub.endsWith("-tutorials") ? "walkthrough-menu-list" : `${sub}-list`;
      await page.getByTestId(sub).click();
      await expect(page.getByTestId(subList)).toBeVisible();
      expect(await itemsUnderRing(page, subList), `${sub}: items under the walkthrough ring`).toEqual([]);
      // Escape closes the submenu only; its menu stays open for the next.
      await page.keyboard.press("Escape");
      await expect(page.getByTestId(subList)).toHaveCount(0);
      await expect(page.getByTestId(list)).toBeVisible();
    }
    await page.keyboard.press("Escape");
    await expect(page.getByTestId(list)).toHaveCount(0);
  }
});
