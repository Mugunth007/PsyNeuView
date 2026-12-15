/**
 * Every option of the show_graph tab, pressed in the real page (#773): what
 * `backend/scripts/show_graph_sweep.py` can't see. Each option on and off
 * again, and all of them quickly one after another, in each composition.
 *
 * On: the picture matches the boxes ticked (the request it answers is the last
 * one sent, nothing is marked out of date, no spinner is left), and no raw
 * Python text shows. Off again: the picture is exactly what it was.
 *
 * Not in CI: slow: minutes per model; run it before a release. SWEEP_MODELS=<comma-separated paths> sweeps other models;
 * SWEEP_OUT=<file> keeps the results as JSON lines.
 */
import type { Page } from "@playwright/test";
import { appendFileSync } from "fs";
import { readOnlyTest as test, expect } from "./test-base";
import { loaded, openModel, REFERENCE_MODELS, settledBoxes, viewSelect } from "./showGraphViews";

const DEMOS = ["nested_compositions", "autodiff_feedforward", "xor_learning", "stroop_with_control", "scheduling_demo"].map(
  (d) => `demos/${d}.py`,
);
const MODELS = process.env.SWEEP_MODELS?.split(",") ?? [...REFERENCE_MODELS, ...DEMOS];

const RAW = /Error:|Traceback|non-zero exit|object (is|has)|failed:|\bNone\b|stderr|JSON/;

interface State {
  svg: string | null;
  error: string | null;
  notes: string[];
  stale: boolean;
}

const boxes = (page: Page) => page.locator('input[data-testid^="show-graph-option-"]');

/** The tab once it has stopped working: what it shows. */
async function settled(page: Page): Promise<State> {
  await expect(page.getByRole("button", { name: "Loading…" }), "the spinner ends").toHaveCount(0, { timeout: 90_000 });
  // A Learning or Controller change also draws the graph again, which can ask for the picture once more.
  let last = "";
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(250);
    const busy = await page.getByRole("button", { name: "Loading…" }).count();
    const now = await page.evaluate(() => document.querySelector('[data-testid="show-graph-picture"]')?.innerHTML ?? "");
    if (!busy && now === last && i > 1) break;
    last = now;
  }
  return page.evaluate(() => {
    const q = (id: string) => document.querySelector(`[data-testid="${id}"]`);
    return {
      svg: q("show-graph-picture")?.innerHTML ?? null,
      error: q("show-graph-error")?.textContent ?? null,
      notes: [...document.querySelectorAll('[data-testid^="show-graph-left-off-"]')].map((e) => e.textContent ?? ""),
      stale: q("show-graph-viewport")?.getAttribute("data-stale") === "true",
    };
  });
}

function report(row: Record<string, unknown>) {
  if (process.env.SWEEP_OUT) appendFileSync(process.env.SWEEP_OUT, `${JSON.stringify(row)}\n`);
}

/** What is wrong with a state, in words; empty when nothing is. */
function wrong(s: State): string[] {
  return [
    ...(s.svg ? [] : ["no picture"]),
    ...(s.error ? [`error: ${s.error.slice(0, 200)}`] : []),
    ...(s.stale ? ["marked out of date"] : []),
    ...s.notes.filter((n) => RAW.test(n)).map((n) => `raw text: ${n}`),
  ];
}

for (const model of MODELS) {
  test(`every show_graph option on and off: ${model}`, async ({ page }) => {
    test.setTimeout(1_200_000);
    const bad: string[] = [];
    const note = (what: string, s: State, extra: string[] = []) => {
      const problems = [...wrong(s), ...extra];
      report({ model, what, problems, notes: s.notes });
      bad.push(...problems.map((p) => `${what}: ${p}`));
    };
    await page.goto("/");
    await openModel(page, model);
    await page.getByTestId("tab-show_graph").click();
    await expect(boxes(page).first()).toBeVisible();

    const select = viewSelect(page);
    const comps = (await select.isVisible().catch(() => false))
      ? await select.locator('optgroup[label="Composition"] option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))
      : [];
    // EGO's EM isn't in the menu; it is entered by its frame's own button, in the view the model opens in.
    const enter = page.getByRole("button", { name: /^Enter composition / });
    const framed = (await enter.evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label")!.replace("Enter composition ", ""))))
      .filter((name) => !comps.includes(name));
    for (const comp of [...framed, ...(comps.length ? comps : [""])]) {
      if (framed.includes(comp)) {
        if (comp !== framed[0]) await Promise.all([loaded(page), select.selectOption("__flat__")]);
        await settledBoxes(page);
        await Promise.all([loaded(page), page.getByRole("button", { name: `Enter composition ${comp}`, exact: true }).click()]);
        await settledBoxes(page);
      } else if (comp) {
        await Promise.all([loaded(page), select.selectOption(comp)]);
        await settledBoxes(page);
      }
      const start = await settled(page);
      note(`${comp} opened`, start);
      const ids = await boxes(page).evaluateAll((els) =>
        els.filter((e) => !(e as HTMLInputElement).disabled).map((e) => e.getAttribute("data-testid")!));
      for (const id of ids) {
        await page.getByTestId(id).click();
        note(`${comp} ${id} pressed`, await settled(page));
        await page.getByTestId(id).click();
        const back = await settled(page);
        note(`${comp} ${id} pressed again`, back, back.svg === start.svg ? [] : ["not the picture it was"]);
      }
      // Quickly: all of them, without waiting, then all of them again.
      for (const id of ids) await page.getByTestId(id).click({ noWaitAfter: true });
      note(`${comp} all pressed quickly`, await settled(page));
      for (const id of [...ids].reverse()) await page.getByTestId(id).click({ noWaitAfter: true });
      const back = await settled(page);
      note(`${comp} all pressed again quickly`, back, back.svg === start.svg ? [] : ["not the picture it was"]);
    }
    expect(bad).toEqual([]);
  });
}
