/**
 * Settings ▸ Appearance ▸ Toolbar ▸ Show tags beside the model name, on (#599).
 *
 * The tags are off by default, so a spec about a tag turns them on before the
 * page loads. What the toolbar says without them is
 * model-title-area.spec.ts's.
 */
import type { Page } from "@playwright/test";

export async function showModelTags(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem("psyneuview.toolbar.modelTags", "shown"));
}
