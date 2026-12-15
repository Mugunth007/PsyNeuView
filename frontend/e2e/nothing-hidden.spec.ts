/**
 * Nothing hidden on the graph: a ratchet (#389, design principle 3).
 *
 * Opens a few representative models in every view the view menu offers, and
 * in each layout the view can show (Custom where it has saved positions, Auto
 * Layered with the direction fixed at Bottom-Up, and Auto Like show_graph).
 * Fits each to the window and scores it in flow units (src/utils/nothingHidden.ts):
 *   - lines through nodes and nodes on nodes: must be 0;
 *   - lines within the gap of a node they don't connect (#525; the default
 *     gap, Settings ▸ Appearance ▸ Gap between lines and other nodes): must be 0;
 *   - line ends sharing a point on a node (#587): must be 0, or in Like
 *     show_graph no more than show_graph's own picture has;
 *   - lines on lines (pairs, and their length), wiggles and hooks (#416),
 *     and the lines' total length and total control points (#597, goals 2
 *     and 3 of the routing order, utils/routeScore.ts): may not go up from
 *     docs/testing-coverage/nothing-hidden-baseline.json;
 *   - in Like show_graph, the canvas may draw show_graph's own overlaps but
 *     add none: show_graph's picture (laid out by the same Graphviz from the
 *     description the app fetched, mapped to the canvas's scale, at twice the
 *     tolerance) must have every pair of lines on lines the canvas has, and
 *     lines on lines may rise above the baseline only as far as show_graph's.
 *     The canvas nudges show_graph's own overlapping lines apart by a few
 *     units (#389, utils/separateCourses.ts), so it may be below them; that
 *     pass must stay cheap (SEPARATION_BUDGET_MS, a guard against blowups:
 *     it takes about 15 ms on EGO).
 *   - with Line names on (#508), names on nodes: must be 0; names on names:
 *     may not go up from the baseline. Placing the names must stay cheap too
 *     (LINE_NAMES_BUDGET_MS).
 * When something improves, the test says so and how to lower the baseline:
 *
 *   PNV_NH_UPDATE_BASELINE=1 npx playwright test e2e/nothing-hidden.spec.ts
 *
 * CI is the reference (#738). The numbers depend on the machine the browser
 * draws on: the page measures each node's text in the system's fonts, and a
 * Mac draws the same model a few units longer or shorter than CI's Linux
 * runner. (Not Graphviz: the canvas and show_graph's picture are laid out by
 * the WebAssembly Graphviz in node_modules, the same everywhere; and not
 * PsyNeuLink: show_graph's description is the same text on both.) So the
 * committed baseline is held only on CI, or where PNV_NH_REFERENCE=1 says the
 * machine draws as CI does. Elsewhere the rules that need no baseline still
 * hold (nothing through a node, no nodes on nodes, names off nodes, nothing
 * show_graph keeps apart, the same nodes, lines and names), and the counts
 * are held to this machine's own baseline, if one was made here for the same
 * browser, Graphviz and PsyNeuLink (PNV_NH_UPDATE_BASELINE=1 on this machine
 * writes it, under e2e/.local/, never the committed one); without one they
 * are reported, not held, and the test says why.
 *
 * The full study, every reference model with marked screenshots, is in the
 * review notes for #389; this is its CI-sized part. To score every reference
 * model and view without the ratchet (the study, #508):
 *
 *   PNV_NH_STUDY=1 npx playwright test e2e/nothing-hidden.spec.ts
 */
import { mutatingTest as test, expect, closePalette } from "./test-base";
import type { Page, Response } from "@playwright/test";
import { Graphviz } from "@hpcc-js/wasm-graphviz";
import { execSync } from "child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { SEPARATION_MEASURE } from "../src/utils/showGraphLayout";
import { LINE_NAMES_MEASURE } from "../src/utils/lineNamePlacement";
import { addedOverlaps, courseTotals, fitToCanvas, ratchet, scoreGeometry, TOL, smoothnessOf, type Measured } from "../src/utils/nothingHidden";
import { readGeometry, showGraphGeometry } from "./nothingHiddenRead";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = path.resolve(__dirname, "..", "..", "backend");
const BASELINE = path.resolve(__dirname, "..", "..", "docs", "testing-coverage", "nothing-hidden-baseline.json");
const UPDATE = process.env.PNV_NH_UPDATE_BASELINE === "1";
const STUDY = process.env.PNV_NH_STUDY === "1";
const UPDATE_COMMAND = "cd frontend && PNV_NH_UPDATE_BASELINE=1 npx playwright test e2e/nothing-hidden.spec.ts";
// #738: the committed baseline is CI's. It is held on CI, or where the
// developer says the machine draws as CI does; anywhere else a baseline made on
// this machine (git-ignored) is held instead, when it matches this machine.
const REGENERATE =
  "copy nothing-hidden-baseline.json, attached to this test in CI's playwright-results artifact, to docs/testing-coverage/ " +
  "(or, on a machine that draws as CI does: PNV_NH_REFERENCE=1 PNV_NH_UPDATE_BASELINE=1 npx playwright test e2e/nothing-hidden.spec.ts)";
const REFERENCE = !!process.env.CI || process.env.PNV_NH_REFERENCE === "1";
const LOCAL_BASELINE = path.resolve(__dirname, ".local", "nothing-hidden-baseline.json");

/** What decides the numbers, besides the code: where the browser draws. */
type Machine = { platform: string; browser: string; graphviz: string; psyneulink: string };
const sameMachine = (a: Partial<Machine> | undefined, b: Machine) =>
  !!a && a.platform === b.platform && a.browser === b.browser && a.graphviz === b.graphviz && a.psyneulink === b.psyneulink;

// The show_graph agreement batch's representative models (the basic Stroop,
// EGO in its nested, flattened and PyTorch views, a learning model, a
// composition inside another), plus Botvinick for its pairs of opposite arrows
// and Kalanthroff, whose Layered view stacks nodes closer than a line's
// clearance (#513), and Cohen & Huston's horse race, whose show_graph courses
// graze COLORS_INPUT at the canvas's node sizes (#525). TD Learning is
// measured twice: as it opens (learning hidden, #527) and with learning shown,
// where its learned projection is drawn as a diamond that is a node like any
// other (#572). Last, a new model (#694).
const LEARNING_SHOWN = " (learning shown)";
const MODELS = [
  "reference_models/stroop_reference_basic.py",
  "reference_models/Giallanza2024_ego_study2.py",
  "reference_models/MontagueDayanSejnowski96.py",
  `reference_models/MontagueDayanSejnowski96.py${LEARNING_SHOWN}`,
  "reference_models/Botvinick_conflict_monitoring_model.py",
  "reference_models/Kalanthroff_PCTC_2018.py",
  "reference_models/Cohen_Huston1994_horse_race.py",
  "demos/nested_compositions.py",
  // A new model as Open ▸ New model writes it (#694): its one line, drawn
  // straight from centre to centre.
  "../frontend/e2e/fixtures/new_model.py",
];

// The study (PNV_NH_STUDY=1): every reference model.
const ALL_REFERENCE_MODELS = () =>
  readdirSync(path.join(BACKEND_DIR, "reference_models"))
    .filter((f) => f.endsWith(".py"))
    .sort()
    .map((f) => `reference_models/${f}`);

// Measurements whose layout changes from run to run, so their counts can't be
// held to a baseline: still measured, and still held to the rules that need
// none (nothing through a node, no nodes on nodes).
// Keyed like the baseline, each with its reason. Empty since #441 made the
// Layered layout of EGO's PyTorch view the same from run to run.
const UNSTEADY: Record<string, string> = {};

// The most one separation pass may take, in the browser (#389). It was about
// 15 ms on EGO's flattened view. Straightening show_graph's nearly straight
// lines (#694), whose cost the owner accepted, makes EGO's largest views
// about 53 ms on a Mac and 100 to 126 ms on CI's runners, so the budget is
// 200: it still only catches a pass gone badly wrong.
const SEPARATION_BUDGET_MS = 200;

// The most one placement of the line names may take, in the browser (#508).
// Under 10 ms on EGO's views; this only catches a pass gone badly wrong.
const LINE_NAMES_BUDGET_MS = 30;

const layoutSelect = (page: Page) =>
  page.locator("select").filter({ has: page.locator("option", { hasText: "Like show_graph" }) }).first();
const viewSelect = (page: Page) =>
  page.locator("select").filter({ has: page.locator("option", { hasText: "Nested (all compositions)" }) }).first();
const loaded = (page: Page) =>
  page.waitForResponse((r) => r.url().includes("/api/model/load") && r.ok(), { timeout: 60000 });

/** Every show_graph description the page fetches. */
function captureShowGraph(page: Page) {
  const all: string[] = [];
  const pending: Promise<void>[] = [];
  page.on("response", (r: Response) => {
    if (!r.url().includes("/api/model/show-graph") || r.request().method() !== "POST") return;
    pending.push(r.json().then((b: { dot?: string }) => { if (r.ok() && b.dot) all.push(b.dot); }).catch(() => {}));
  });
  return { all, settle: () => Promise.all(pending).then(() => {}) };
}

/** Wait until the app is idle and two reads of the canvas a moment apart agree. */
async function settled(page: Page) {
  await expect(page.getByTestId("busy-wheel")).toHaveCount(0, { timeout: 60000 }).catch(() => {});
  const read = () =>
    page
      .getByTestId("graph-canvas")
      .locator(".react-flow__node, path.react-flow__edge-path, [data-testid=line-name]")
      .evaluateAll((els) =>
        els.map((el) => {
          // A line's whole course, not just its box: the router can redraw a
          // line within the same box after the nodes have stopped moving.
          if (el.tagName === "path") return el.getAttribute("d") ?? "";
          const r = el.getBoundingClientRect();
          return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join(",");
        }),
      );
  let last = JSON.stringify(await read());
  for (let i = 0; i < 25; i++) {
    await page.waitForTimeout(300);
    const now = JSON.stringify(await read());
    if (now === last) break;
    last = now;
  }
}

async function openModel(page: Page, model: string) {
  const file = path.basename(model);
  await page.getByTestId("open-menu").click();
  await page.getByTestId("open-menu-open-from-path").click();
  const prompt = page.locator('input[placeholder*="/path/to/model.py"]');
  await prompt.fill(path.join(BACKEND_DIR, model));
  await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes("/api/model/load") && (r.request().postData() ?? "").includes(file),
      { timeout: 60000 },
    ),
    prompt.press("Enter"),
  ]);
  await expect(page.getByTestId("graph-canvas").locator(".react-flow__node").first()).toBeVisible({ timeout: 60000 });
  await namesOn(page);
  await settled(page);
}

/** Show learning (#527: it starts hidden); the model reloads with it. */
async function showLearning(page: Page) {
  await page.getByTestId("graph-view-options-button").click();
  const box = page.getByTestId("graph-view-option-learning");
  if (!(await box.isChecked())) await Promise.all([loaded(page), box.click()]);
  await page.keyboard.press("Escape");
  await expect(page.locator(".react-flow__node-learnedProjectionNode").first()).toBeVisible({ timeout: 30000 });
  await settled(page);
}

/** #508: the names are scored with Line names on. */
async function namesOn(page: Page) {
  await page.getByTestId("graph-view-options-button").click();
  const box = page.getByTestId("graph-view-option-line-names");
  if (!(await box.isChecked())) await box.check();
  await page.keyboard.press("Escape");
}

async function views(page: Page): Promise<{ value: string; label: string }[]> {
  const select = viewSelect(page);
  if (!(await select.isVisible().catch(() => false))) return [{ value: "", label: "the model" }];
  return select.locator("option").evaluateAll((os) =>
    os.map((o) => ({ value: (o as HTMLOptionElement).value, label: (o.textContent ?? "").trim() })),
  );
}

/** Lay the view out afresh in `style`; Layered runs Bottom-Up, as show_graph does. */
async function setLayout(page: Page, style: "layered" | "showgraph") {
  const sel = layoutSelect(page);
  // Always arrive from the other layout, so every measurement starts from the
  // same state whatever was open before it (Layered draws a few routed lines
  // slightly differently otherwise, and a borderline wiggle comes and goes).
  if (style === "layered" && (await sel.inputValue()) !== "showgraph") await setLayout(page, "showgraph");
  if (style === "showgraph" && (await sel.inputValue()) !== "layered") await setLayout(page, "layered");
  if (style === "showgraph") {
    // show_graph's description is fetched, then the relayout lands. A view
    // drawing the same graph as the last reuses the layout and fetches nothing,
    // and so does one whose description was fetched when it opened. The
    // request, when there is one, goes out as the option is chosen.
    const asked = page
      .waitForRequest((r) => r.url().includes("/api/model/show-graph") && r.method() === "POST", { timeout: 1500 })
      .catch(() => null);
    await sel.selectOption(style);
    const request = await asked;
    if (request) await request.response();
    await page.waitForTimeout(500);
  } else {
    await sel.selectOption(style);
    await page.getByTestId("graph-view-options-button").click();
    await page.getByTestId("graph-view-option-direction").selectOption("BT");
    await page.keyboard.press("Escape");
  }
  await settled(page);
}

async function measure(page: Page, dots?: { gv: Graphviz; all: string[] }): Promise<Measured & { worst: string[] }> {
  await page.getByTestId("graph-canvas").locator(".react-flow__controls-fitview").click();
  await settled(page);
  const geo = await readGeometry(page);
  const s = scoreGeometry(geo);
  const sm = smoothnessOf(geo.edges);
  const totals = courseTotals(geo.edges);
  const m: Measured & { worst: string[] } = {
    edges: s.edges,
    nodes: s.nodes,
    throughNodePairs: s.throughNodePairs,
    nearNodePairs: s.nearNodePairs,
    nodeOverlapPairs: s.nodeOverlapPairs,
    sharedEndPairs: s.sharedEndPairs,
    edgeOverlapPairs: s.edgeOverlapPairs,
    edgeOverlapLen: s.edgeOverlapLen,
    wiggles: sm.wiggles,
    hooks: sm.hooks,
    lineLength: totals.lineLength,
    controlPoints: totals.controlPoints,
    names: s.names,
    nameNamePairs: s.nameNamePairs,
    nameNodePairs: s.nameNodePairs,
    worst: [...s.worst, ...sm.worst],
  };
  const placing = await page.evaluate((name) => performance.getEntriesByName(name).map((e) => e.duration), LINE_NAMES_MEASURE);
  if (placing.length) {
    const slowest = Math.max(...placing);
    m.worst.push(`placing the line names took ${slowest.toFixed(1)} ms at most (${placing.length} passes)`);
    expect(slowest, `placing the line names takes under ${LINE_NAMES_BUDGET_MS} ms`).toBeLessThan(LINE_NAMES_BUDGET_MS);
    await page.evaluate((name) => performance.clearMeasures(name), LINE_NAMES_MEASURE);
  }
  if (dots?.all.length) {
    // The description that draws most of the canvas's nodes, the latest on a tie.
    const names = new Set(geo.nodes.filter((n) => !n.frame).map((n) => n.id));
    let best: ReturnType<typeof showGraphGeometry> | null = null;
    for (const dot of [...dots.all].reverse()) {
      const g = showGraphGeometry(dots.gv, dot, names);
      if (!best || g.hits > best.hits) best = g;
    }
    if (best) {
      // show_graph's own picture at the canvas's scale, at twice the
      // tolerance: a pair a pixel either side of the line in the two pictures
      // is show_graph's, not the canvas's.
      const own = scoreGeometry(fitToCanvas(best.geo, geo), 2 * TOL);
      m.showGraphOverlapPairs = own.edgeOverlapPairs;
      m.showGraphOverlapLen = own.edgeOverlapLen;
      m.showGraphSharedEndPairs = own.sharedEndPairs;
      m.showGraphAdded = addedOverlaps(s.overlapPairs, own.overlapPairs);
      m.worst.push(...own.worst.map((w) => `show_graph's own: ${w}`));
    }
    const took = await page.evaluate((name) => performance.getEntriesByName(name).map((e) => e.duration), SEPARATION_MEASURE);
    if (took.length) {
      const slowest = Math.max(...took);
      m.worst.push(`separating show_graph's lines took ${slowest.toFixed(1)} ms at most (${took.length} passes)`);
      expect(slowest, `separating show_graph's lines takes under ${SEPARATION_BUDGET_MS} ms`).toBeLessThan(SEPARATION_BUDGET_MS);
    }
  }
  return m;
}

test("nothing hidden: representative models hold the line on overlaps, wiggles and hooks", { tag: "@ci" }, async ({ page, request }) => {
  test.setTimeout(8 * 60_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/");
  await closePalette(page);
  const gv = await Graphviz.load();
  const info = await (await request.get("/api/settings/info")).json().catch(() => ({}));
  const machine: Machine = {
    platform: process.platform,
    browser: `${page.context().browser()?.browserType().name() ?? "browser"} ${page.context().browser()?.version() ?? "?"}`,
    graphviz: `${gv.version()} (WebAssembly)`,
    psyneulink: String(info?.psyneulink?.version ?? "unknown"),
  };
  const captured = captureShowGraph(page);
  const results: Record<string, Measured> = {};
  let clock = Date.now();
  const record = (key: string, m: Measured & { worst: string[] }) => {
    const { worst, ...counts } = m;
    results[key] = counts;
    const took = ((Date.now() - clock) / 1000).toFixed(1);
    clock = Date.now();
    console.log(`${key} (${took} s): ${JSON.stringify(counts)}${worst.length ? `\n    ${worst.join("\n    ")}` : ""}`);
  };

  // PNV_NH_MODELS=a.py,b.py narrows the models while working on one (the
  // ratchet then reports the rest as not measured).
  const only = process.env.PNV_NH_MODELS?.split(",").filter(Boolean);
  for (const entry of (STUDY ? ALL_REFERENCE_MODELS() : MODELS).filter((m) => !only?.length || only.some((o) => m.replace(LEARNING_SHOWN, "").endsWith(o)))) {
    const learning = entry.endsWith(LEARNING_SHOWN);
    const model = entry.replace(LEARNING_SHOWN, "");
    // Each model on a freshly loaded page, so what was open before can't
    // change how it is laid out (Layered places EGO's PyTorch view
    // differently after another model has been open).
    await page.goto("/");
    await closePalette(page);
    await openModel(page, model);
    if (learning) await showLearning(page);
    for (const view of await views(page)) {
      const key = (layout: string) => `${path.basename(model)}${learning ? LEARNING_SHOWN : ""} | ${view.label} | ${layout}`;
      const from = captured.all.length;
      const select = viewSelect(page);
      if (view.value && (await select.inputValue()) !== view.value) {
        await Promise.all([loaded(page), select.selectOption(view.value)]);
      }
      await settled(page);
      // A view with saved positions opens in Custom: score that, then go to Auto.
      const custom = page.getByRole("button", { name: /^Layout: Custom$/ });
      if (await custom.isVisible().catch(() => false)) {
        record(key("Custom"), await measure(page));
        await Promise.all([loaded(page), custom.click()]);
        await settled(page);
      }
      await setLayout(page, "layered");
      record(key("Layered, Bottom-Up"), await measure(page));
      await setLayout(page, "showgraph");
      await captured.settle();
      // The descriptions fetched since the view was chosen; none when it draws
      // the same graph as the last view, which reuses that layout.
      const all = captured.all.length > from ? captured.all.slice(from) : captured.all.slice(-1);
      record(key("Like show_graph"), await measure(page, { gv, all }));
    }
  }

  if (STUDY) {
    // The study reports; the ratchet holds only the representative models.
    const totals = Object.values(results).reduce(
      (t, m) => ({ nameNamePairs: t.nameNamePairs + (m.nameNamePairs ?? 0), nameNodePairs: t.nameNodePairs + (m.nameNodePairs ?? 0) }),
      { nameNamePairs: 0, nameNodePairs: 0 },
    );
    console.log(`\nStudy: ${Object.keys(results).length} measurements; line names on names ${totals.nameNamePairs}, on nodes ${totals.nameNodePairs}`);
    if (process.env.PNV_NH_STUDY_OUT) writeFileSync(process.env.PNV_NH_STUDY_OUT, JSON.stringify(results, null, 1) + "\n");
    return;
  }

  // Counts only: a pair show_graph keeps apart is a failure whatever the baseline says.
  const sorted = Object.fromEntries(
    Object.keys(results)
      .sort()
      .map((k) => {
        const { showGraphAdded: _added, ...counts } = results[k];
        return [k, counts];
      }),
  );
  if (REFERENCE) {
    const commit = (() => { try { return execSync("git rev-parse --short=10 HEAD").toString().trim(); } catch { return ""; } })();
    const text =
      JSON.stringify(
        {
          about:
            "The 'nothing hidden' ratchet (#389): e2e/nothing-hidden.spec.ts fails if, for any model | view | layout, " +
            "lines on lines (pairs, or length by more than a few units), wiggles, hooks, total line length or total control points (#597) rise above these values. " +
            "Lines through nodes, lines within the gap of a node they don't connect (#525), nodes on nodes, line ends sharing a point on a node (#587; in Like show_graph, no more than show_graph's own) and line names on nodes " +
            "(#508, measured with Line names on) must be 0 whatever this says; " +
            "pairs of line names on each other may not rise either. Lower these in the pull request that improves them. " +
            "Measured on CI, the reference (#738): a Mac draws some views a little differently, so it holds these counts only against a baseline of its own.",
          regenerate: REGENERATE,
          measured: new Date().toISOString().slice(0, 10),
          commit,
          machine,
          views: sorted,
        },
        null,
        1,
      ) + "\n";
    // Every reference run keeps the baseline it would write, in the run's
    // results (CI's playwright-results artifact), so lowering the committed
    // one never needs a machine that draws as CI does (#738).
    await test.info().attach("nothing-hidden-baseline.json", { body: text, contentType: "application/json" });
    if (UPDATE) {
      writeFileSync(BASELINE, text);
      console.log(`Wrote ${path.relative(process.cwd(), BASELINE)} (${Object.keys(results).length} measurements).`);
    }
  } else if (UPDATE) {
    // This machine's own baseline (#738): never the committed one, which is CI's.
    mkdirSync(path.dirname(LOCAL_BASELINE), { recursive: true });
    writeFileSync(LOCAL_BASELINE, JSON.stringify({ machine, measured: new Date().toISOString().slice(0, 10), views: sorted }, null, 1) + "\n");
    console.log(
      `Wrote this machine's baseline, ${path.relative(process.cwd(), LOCAL_BASELINE)} (${Object.keys(results).length} measurements; not committed). ` +
        "The committed baseline is CI's (docs/testing.md, 'Nothing hidden').",
    );
  }

  expect(existsSync(BASELINE), `${BASELINE} exists (make it with: ${UPDATE_COMMAND})`).toBe(true);
  const reference = JSON.parse(readFileSync(BASELINE, "utf8")).views as Record<string, Measured>;
  // #738: which baseline the counts are held to here.
  const local = !REFERENCE && existsSync(LOCAL_BASELINE)
    ? (JSON.parse(readFileSync(LOCAL_BASELINE, "utf8")) as { machine?: Machine; views: Record<string, Measured> })
    : null;
  const held: { views: Record<string, Measured>; by: string } | null = REFERENCE
    ? { views: reference, by: "CI's (the reference)" }
    : local && sameMachine(local.machine, machine)
      ? { views: local.views, by: `this machine's own (${path.relative(process.cwd(), LOCAL_BASELINE)})` }
      : null;
  if (!held) {
    const why =
      `This machine (${machine.platform}, ${machine.browser}, Graphviz ${machine.graphviz}, PsyNeuLink ${machine.psyneulink}) ` +
      `isn't CI, which the committed baseline is measured on, and ` +
      (local ? `its own baseline was made for another (${JSON.stringify(local.machine)})` : "has no baseline of its own") +
      `. So lines on lines, wiggles, hooks, line length and control points are reported, not held; ` +
      `the rules that need no baseline still are. To hold them here, make this machine's baseline on the base branch first ` +
      `(PNV_NH_UPDATE_BASELINE=1, written to e2e/.local/, not committed), or set PNV_NH_REFERENCE=1 on a machine that draws as CI does.`;
    test.info().annotations.push({ type: "nothing-hidden counts not held", description: why });
    console.log(`\nNothing hidden: ${why}`);
    const against = ratchet(results, reference, new Set(Object.keys(UNSTEADY)));
    if (against.failures.length) {
      console.log(`Against CI's baseline (for information; a Mac draws some views a little longer or shorter):\n  ${against.failures.join("\n  ")}`);
    }
  }
  // Without a baseline for this machine, every measurement is held only to the
  // rules that need none, as an unsteady one is.
  const { failures, improvements } = ratchet(
    results,
    held?.views ?? reference,
    new Set(held ? Object.keys(UNSTEADY) : Object.keys(results)),
  );
  if (held && !REFERENCE) console.log(`\nNothing hidden: counts held to ${held.by}.`);
  if (improvements.length && !UPDATE && REFERENCE) {
    console.log(
      `\nNothing hidden: ${improvements.length} measurement(s) improved:\n  ${improvements.join("\n  ")}\n` +
        `Lock the improvement in by lowering the baseline in this pull request: ${REGENERATE}\n`,
    );
  }
  expect(failures, "nothing-hidden ratchet (docs/testing.md, 'Nothing hidden')").toEqual([]);
});
