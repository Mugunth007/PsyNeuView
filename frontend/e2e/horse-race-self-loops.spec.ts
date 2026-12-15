/**
 * The horse race's self-loops are where show_graph draws them, and about its
 * size (#771). Cohen & Huston (1994), in Like show_graph.
 *
 * show_graph puts all four loops on the right of their nodes, 18 points out
 * whatever the node's size. COLORS HIDDEN's used to go on top, because a loop
 * was tried at full size on every side before a smaller one on the right, and
 * every loop was about three times show_graph's. TASK's stays off the right on
 * purpose: there it would cross the two lines between TASK and COLORS HIDDEN.
 */
import { mutatingTest as test, expect, closePalette } from "./test-base";
import { loaded, openModel, settledBoxes } from "./showGraphViews";
import { readGeometry } from "./nothingHiddenRead";
import { loopLook } from "../src/utils/layoutAgreement";
import { LOOP_LINE_CLEARANCE, loopContact, pathPoints } from "../src/utils/selfLoop";
import type { Page } from "@playwright/test";

const ON_THE_RIGHT = ["COLORS HIDDEN", "RESPONSE", "WORDS HIDDEN"];
// The gap a line keeps from nodes it doesn't connect (Settings ▸ Appearance), as it starts.
const GAP = 8;

/** Each self-loop's path by its node, in flow units, once two reads agree. */
async function loopPaths(page: Page): Promise<Record<string, string>> {
  const read = () =>
    page
      .getByTestId("graph-canvas")
      .locator('path.react-flow__edge-path[data-self-loop="true"]')
      .evaluateAll((ps) => ps.map((p) => [(p.getAttribute("data-ends") ?? "").split("\u0000")[0], p.getAttribute("d") ?? ""]));
  let last = await read();
  await expect
    .poll(async () => {
      const now = await read();
      const same = JSON.stringify(now) === JSON.stringify(last);
      last = now;
      return same && now.length;
    }, { intervals: [400], timeout: 15_000 })
    .toBe(4);
  return Object.fromEntries(last);
}

test("the horse race's self-loops sit on the right, as show_graph's do, travel downward and touch nothing", { tag: "@ci" }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await closePalette(page);
  await openModel(page, "reference_models/Cohen_Huston1994_horse_race.py");
  const custom = page.getByRole("button", { name: /^Layout: Custom$/ });
  if (await custom.isVisible().catch(() => false)) {
    await Promise.all([loaded(page), custom.click()]);
    await settledBoxes(page);
  }
  // The suite starts in Layered; the layout under test is chosen here.
  const layout = page.locator("select").filter({ has: page.locator("option", { hasText: "Like show_graph" }) }).first();
  await layout.selectOption("showgraph");
  // Its lines are drawn on show_graph's own courses: the layout has landed.
  await expect(page.locator("path.pnv-edge-showgraph")).toHaveCount(11, { timeout: 30_000 });
  await settledBoxes(page);

  const paths = await loopPaths(page);
  const geo = await readGeometry(page);
  const lines = geo.edges.filter((e) => e.s !== e.t).map((e) => e.pts);
  expect(lines).toHaveLength(11);

  for (const [node, d] of Object.entries(paths)) {
    const points = pathPoints(d, 2);
    const n = geo.nodes.find((g) => g.id === node)!;
    const box = { x: n.x0, y: n.y0, w: n.x1 - n.x0, h: n.y1 - n.y0 };
    const look = loopLook({ box, points });

    if (ON_THE_RIGHT.includes(node)) expect(look.side, `${node}'s loop`).toBe("right");
    // Downward: it leaves high and comes back low.
    expect(points[points.length - 1].y - points[0].y, `${node}'s loop comes back lower than it leaves`).toBeGreaterThan(20);
    // Show_graph's size: a fifth to a half of the radius, not two thirds and more.
    expect(look.reach, `${node}'s loop, as a share of the radius`).toBeLessThan(0.55);
    expect(look.reach, `${node}'s loop, as a share of the radius`).toBeGreaterThan(0.15);

    // Nothing hidden: no other line near it, and no other node within the gap.
    const boxes = geo.nodes
      .filter((g) => g.id !== node && !g.frame)
      .map((g) => ({ x: g.x0 - GAP + 1, y: g.y0 - GAP + 1, w: g.x1 - g.x0 + 2 * GAP - 2, h: g.y1 - g.y0 + 2 * GAP - 2 }));
    const { onLines, inNodes } = loopContact(points, lines, boxes, LOOP_LINE_CLEARANCE - 1);
    expect(onLines, `${node}'s loop touches no other arrow`).toBe(0);
    expect(inNodes, `${node}'s loop keeps off the other nodes`).toBe(0);
  }
  expect(Object.keys(paths).sort()).toEqual([...ON_THE_RIGHT, "TASK"].sort());
});
