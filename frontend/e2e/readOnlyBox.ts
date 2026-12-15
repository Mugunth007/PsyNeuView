/**
 * The code editor's read-only box (#767): hidden until someone tries to
 * change the text. What brings it up and what doesn't is
 * read-only-box.spec.ts's; other specs try to type and read what it says.
 */
import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

export const readOnlyBox = (page: Page) => page.getByTestId("read-only-box");

/** Nothing until now; then type a letter, and the box is there. */
export async function tryToType(page: Page): Promise<void> {
  await expect(page.locator(".cm-content")).toHaveAttribute("aria-readonly", "true");
  await expect(readOnlyBox(page)).toHaveCount(0);
  await page.locator(".cm-line").nth(5).click();
  await page.keyboard.type("x");
  await expect(readOnlyBox(page)).toBeVisible();
}
