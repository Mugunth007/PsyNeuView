/**
 * After a model error, the model engine recovers without a server restart (#634).
 *
 * The report: after an error "the underlying interpreter seemed to continue in
 * an errored state even across page refresh … I had to restart the server."
 * The rename case (#632) did that: typing over a node's name passes through
 * `name=''`, which left PsyNeuLink's name registry unclearable in the worker,
 * so every later build failed. Now a build that raises outside the model's own
 * code is built again in a fresh engine, and PsyNeuView ▸ Restart model engine (Help's until #729) is
 * there as a last resort.
 */
import { readOnlyTest as test, expect, closePalette } from "./test-base";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";

type Page = import("@playwright/test").Page;

const BASE = `import psyneulink as pnl

color = pnl.TransferMechanism(name='COLOR INPUT', input_shapes=[2])
response = pnl.TransferMechanism(name='RESPONSE', input_shapes=[2])

comp = pnl.Composition(name='comp', pathways=[color, response])
`;

async function open(page: Page, file: string) {
  await page.goto("/");
  await closePalette(page);
  await page.getByTestId("open-menu").click();
  await page.getByTestId("open-menu-open-from-path").click();
  const prompt = page.locator('input[placeholder*="/path/to/model.py"]');
  await prompt.fill(file);
  await prompt.press("Enter");
  await page.getByRole("button", { name: /^Skip$/ }).click({ timeout: 5000 }).catch(() => {});
}

const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);

async function typeAndPreview(page: Page, text: string) {
  const previewed = page.waitForResponse((r) => r.url().endsWith("/api/model/preview"), { timeout: 60_000 });
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
  return (await (await previewed).json()) as { model?: { error?: string } };
}

test.describe("the model engine recovers after an error (#634)", { tag: "@ci" }, () => {
  test("after the rename case, the next build, a page reload and a run all work, and Help restarts the engine", async ({ page }) => {
    test.setTimeout(240_000);
    const dir = mkdtempSync(path.join(tmpdir(), "engine634-"));
    const file = path.join(dir, "engine634.py");
    writeFileSync(file, BASE);
    await open(page, file);
    await expect(node(page, "COLOR INPUT")).toBeVisible({ timeout: 90_000 });

    await typeAndPreview(page, BASE.replace("name='COLOR INPUT'", "name=''"));
    const next = await typeAndPreview(page, BASE.replace("name='COLOR INPUT'", "name='HUE'"));
    expect(next.model?.error ?? "").toBe("");
    await expect(node(page, "HUE")).toBeVisible({ timeout: 60_000 });

    // A page reload, then the file opened again: it builds.
    await page.reload();
    await open(page, file);
    await expect(node(page, "COLOR INPUT")).toBeVisible({ timeout: 90_000 });

    // And it runs.
    const run = await page.request.post("/api/model/run", {
      data: { file_path: file, composition_name: "comp", inputs: { color: [[1, 0]] } },
    });
    expect(run.status(), await run.text()).toBe(200);

    // The last resort, from the PsyNeuView menu (#729).
    await page.getByTestId("app-menu-button").click();
    const restarted = page.waitForResponse((r) => r.url().endsWith("/api/engine/restart") && r.ok(), { timeout: 60_000 });
    await page.getByTestId("app-menu-restart-engine").click();
    await restarted;
    await expect(page.getByText("Model engine restarted").first()).toBeVisible({ timeout: 60_000 });
    await expect(node(page, "COLOR INPUT")).toBeVisible();
  });

  test("Restart model engine sits beside Copy under an error's details", async ({ page }) => {
    test.setTimeout(120_000);
    const file = path.join(mkdtempSync(path.join(tmpdir(), "engine634b-")), "bad634.py");
    writeFileSync(file, BASE.replace("pathways=[color, response]", "pathways=[color, missing]"));
    await open(page, file);
    await page.getByTestId("error-details-toggle").first().click({ timeout: 90_000 });
    const restarted = page.waitForResponse((r) => r.url().endsWith("/api/engine/restart") && r.ok(), { timeout: 60_000 });
    await page.getByTestId("error-details-restart-engine").first().click();
    await restarted;
    await expect(page.getByText(/Model engine restarted/).first()).toBeVisible({ timeout: 60_000 });
  });
});
