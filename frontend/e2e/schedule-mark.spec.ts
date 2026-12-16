/**
 * The clock on a node with a scheduling condition (#770): drawn by each node
 * that has one, covering nothing and covered by nothing (nothing hidden on the
 * graph, #389) in every view and layout, with ports, order badges, scheduling
 * arrows and line names shown as well; it reads the condition, opens its
 * section, and one setting hides it.
 */
import type { Page } from "@playwright/test";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { mutatingTest as test, expect, closePalette, fitGraph, showSchedulingArrows } from "./test-base";
import { openModel, viewSelect } from "./showGraphViews";
import { readGeometry } from "./nothingHiddenRead";
import { MARK_SIZE, meetsSolid, toLine } from "../src/utils/scheduleMarkPlacement";

const marks = (page: Page) => page.getByTestId("schedule-mark");
const layoutSelect = (page: Page) =>
  page.locator("select").filter({ has: page.locator("option", { hasText: "Like show_graph" }) }).first();

// Every bundled model whose code puts a condition on a node, and one with the
// hard cases: a self-loop, a nested model, a condition on a composition.
const HARD = `import psyneulink as pnl

loop = pnl.RecurrentTransferMechanism(name='LOOP', input_shapes=2)
other = pnl.TransferMechanism(name='OTHER', input_shapes=2)
inside = pnl.TransferMechanism(name='INSIDE', input_shapes=2)
deeper = pnl.RecurrentTransferMechanism(name='DEEPER', input_shapes=2)
inner = pnl.Composition(name='INNER', pathways=[[inside, deeper]])
last = pnl.TransferMechanism(name='LAST', input_shapes=2)
outer = pnl.Composition(name='OUTER', pathways=[[loop, inner, last], [other, inner]])
outer.add_projection(pnl.MappingProjection(), loop, last)
outer.scheduler.add_condition(loop, pnl.AtPass(0))
outer.scheduler.add_condition(other, pnl.AfterNCalls(loop, 1))
outer.scheduler.add_condition(inner, pnl.EveryNCalls(loop, 1))
outer.scheduler.add_condition(last, pnl.AfterNode(other))
inner.scheduler.add_condition(inside, pnl.AtPass(0))
inner.scheduler.add_condition(deeper, pnl.EveryNCalls(inside, 1))
`;
const MODELS = [
  "reference_models/Giallanza2024_ego_study2.py",
  "demos/stroop_with_control.py",
  "demos/scheduling_demo.py",
  "demos/ego_coffee_shop.py",
];

/** Each mark that meets something drawn, by name. Empty: nothing is hidden. */
async function covered(page: Page): Promise<string[]> {
  const geo = await readGeometry(page);
  const { clocks, small, shapes, frames } = await page.getByTestId("graph-canvas").evaluate((canvas) => {
    const viewport = canvas.querySelector<HTMLElement>(".react-flow__viewport")!;
    const m = new DOMMatrix(getComputedStyle(viewport).transform);
    const pane = canvas.querySelector(".react-flow")!.getBoundingClientRect();
    const box = (el: Element, id: string) => {
      const r = el.getBoundingClientRect();
      const x0 = (r.left - pane.left - m.e) / m.a, y0 = (r.top - pane.top - m.f) / m.a;
      return { id, x0, y0, x1: x0 + r.width / m.a, y1: y0 + r.height / m.a };
    };
    const all = (css: string) => [...canvas.querySelectorAll(css)]
      .filter((el) => el.getBoundingClientRect().width > 0.5 && getComputedStyle(el).visibility !== "hidden" && Number(getComputedStyle(el).opacity) > 0)
      .map((el) => box(el, el.getAttribute("data-testid") ?? el.className.toString().slice(0, 40)));
    return {
      clocks: [...canvas.querySelectorAll('[data-testid="schedule-mark"]')].map((el) => box(el, el.getAttribute("data-node-id")!)),
      small: all('[data-testid="edge-arrowhead"], [data-testid="edge-port-dot"], [data-testid^="run-badge-"], [data-testid="node-order-badge"], [data-testid^="value-pill-"], [data-testid="composition-frame-name"], .react-flow__handle'),
      shapes: Object.fromEntries([...canvas.querySelectorAll<HTMLElement>("[data-node-shape]")].map((el) => [el.closest<HTMLElement>(".react-flow__node")!.dataset.id, el.dataset.nodeShape])),
      frames: [...canvas.querySelectorAll<HTMLElement>(".react-flow__node-compositionNode button")].map((el) => box(el, "frame button")),
    };
  });
  const out: string[] = [];
  const r = MARK_SIZE / 2;
  for (const c of clocks) {
    const p = { x: (c.x0 + c.x1) / 2, y: (c.y0 + c.y1) / 2 };
    for (const n of geo.nodes) {
      if (n.frame) {
        const border = [{ x: n.x0, y: n.y0 }, { x: n.x1, y: n.y0 }, { x: n.x1, y: n.y1 }, { x: n.x0, y: n.y1 }, { x: n.x0, y: n.y0 }];
        if (toLine(p, border) < r) out.push(`${c.id}'s clock is on the border of ${n.id}`);
      } else if (meetsSolid(p, r, n, /oval|circle/.test(shapes[n.id] ?? ""))) out.push(`${c.id}'s clock is on ${n.id}`);
    }
    for (const e of geo.edges) if (toLine(p, e.pts) < r) out.push(`${c.id}'s clock is on the line ${e.id}`);
    for (const b of [...(geo.labels ?? []), ...small, ...frames]) if (meetsSolid(p, r, b, false)) out.push(`${c.id}'s clock is on ${b.id}`);
    for (const d of clocks) if (d.id < c.id && Math.hypot(p.x - (d.x0 + d.x1) / 2, p.y - (d.y0 + d.y1) / 2) < 2 * r) out.push(`${c.id}'s clock is on ${d.id}'s`);
  }
  return out;
}

async function open(page: Page, model: string) {
  await openModel(page, model);
  await page.getByRole("button", { name: /^Skip$/ }).click({ timeout: 2000 }).catch(() => {});
  await closePalette(page);
}
function hard(): string {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "marks770-")), "hard.py");
  writeFileSync(file, HARD);
  return file;
}

test.use({ viewport: { width: 1600, height: 1000 } });
test.describe.configure({ timeout: 300_000 });

for (const model of [...MODELS, "hard"]) {
  test(`the clocks hide nothing in any view or layout: ${path.basename(model)}`, { tag: ["@ci"] }, async ({ page }, info) => {
    await showSchedulingArrows(page);
    // Who has a condition, as the server last said.
    let owners = new Set<string>();
    page.on("response", async (r) => {
      const reply = r.url().includes("/api/model/") ? await r.json().catch(() => null) : null;
      type Said = { owner: string }[];
      const schedules = reply?.model?.schedules as { conditions: Said; ordering: Said }[] | undefined;
      if (schedules) owners = new Set(schedules.flatMap((x) => [...x.conditions, ...x.ordering].map((c) => c.owner)));
    });
    await page.goto("/");
    await open(page, model === "hard" ? hard() : model);
    await expect(marks(page).first()).toBeVisible({ timeout: 30_000 });
    const views = await viewSelect(page).locator("option").evaluateAll((os) => os.filter((o) => !(o as HTMLOptionElement).disabled).map((o) => (o as HTMLOptionElement).value));
    if (views.length === 0) views.push("one view");
    // It opens on its first composition; the outer one, then everything with it drawn.
    if (model === "hard") views.push("outer", "__flat__");
    const layouts = await layoutSelect(page).locator("option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    const seen: string[] = [];
    for (const view of views) {
      if (views.length > 1 && (await viewSelect(page).inputValue()) !== view) {
        await Promise.all([
          page.waitForResponse((r) => r.url().includes("/api/model/") && r.ok(), { timeout: 60_000 }).catch(() => {}),
          viewSelect(page).selectOption(view),
        ]);
      }
      for (const layout of layouts) {
        if (await layoutSelect(page).isEnabled()) await layoutSelect(page).selectOption(layout);
        await fitGraph(page);
        await test.step(`${view}, ${layout}`, async () => {
          // Settled: the marks are placed after the lines and the names.
          await expect.poll(() => covered(page), { timeout: 15_000, message: `${view}, ${layout}` }).toEqual([]);
          const drawn = await page.locator(".react-flow__node-mechanismNode, .react-flow__node-compositionNode")
            .evaluateAll((els) => els.map((el) => el.getAttribute("data-id")!));
          expect((await marks(page).evaluateAll((els) => els.map((el) => el.getAttribute("data-node-id")!))).sort(), "every node with a condition has one")
            .toEqual(drawn.filter((id) => owners.has(id)).sort());
          seen.push(`${view} ${layout}: ${await marks(page).count()}`);
        });
      }
    }
    info.annotations.push({ type: "marks", description: seen.join("; ") });
    console.log(`MARKS ${path.basename(model)} ${seen.join("; ")}`);
  });
}

test("a clock reads its condition, opens its section, and one setting hides it @ci", async ({ page }) => {
  await page.goto("/");
  const file = hard();
  await open(page, file);
  await viewSelect(page).selectOption("outer");
  const mark = page.locator('[data-testid="schedule-mark"][data-node-id="OTHER"]');
  await expect(mark).toHaveAttribute("aria-label", "OTHER runs after LOOP has run 1 time. Open its schedule.");
  await mark.click({ button: "right" });
  await expect(page.getByTestId("node-menu-remove-condition")).toBeVisible();
  await page.keyboard.press("Escape");
  await mark.focus();
  await page.keyboard.press("Enter");
  const section = page.getByTestId("panel-inspector").getByTestId("node-schedule");
  await expect(section).toContainText("after LOOP has run");
  await expect(section).toBeInViewport();

  await page.getByTestId("settings-button").click();
  await page.getByTestId("settings-section-appearance").click();
  await expect(page.getByTestId("setting-graph-schedule-marks")).toHaveValue("shown");
  await page.getByTestId("setting-graph-schedule-marks").selectOption("hidden");
  await page.keyboard.press("Escape");
  await expect(marks(page)).toHaveCount(0);
  await page.reload();
  await openModel(page, file);
  await expect(marks(page)).toHaveCount(0);
});
