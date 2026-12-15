import { afterEach, describe, it, expect, vi } from "vitest";
import type { Edge, Node } from "@xyflow/react";
import { Graphviz } from "@hpcc-js/wasm-graphviz";
import {
  applyShowGraphPlacement,
  applyShowGraphPlacementWithCurves,
  computeShowGraphPlacement,
  coursePieces,
  curveBends,
  cutToOutlines,
  getShowGraphPlacement,
  graphSignature,
  knownSize,
  memberAtPort,
  piecesPath,
  placementFromGraphviz,
  placementKey,
  scaleFor,
  selfLoopLines,
  simplify,
  splitCubic,
  type Cubic,
  type ShowGraphRequest,
} from "./showGraphLayout";
import { curveFits } from "@/stores/showGraphCurvesStore";
import { pathPoints, placeSelfLoop } from "@/utils/selfLoop";

// show_graph(output_fmt="source") for the bundled Stroop reference model
// (backend/reference_models/stroop_reference_basic.py), as the backend returns
// it. show_graph draws it with word_input, task_input, color_input along the
// bottom, the hidden layers above, then output, then decision.
const STROOP_DOT = `digraph stroop_model {
	graph [label=stroop_model overlap=False rankdir=BT]
	node [color=black fontname=arial fontsize=12 penwidth=1 shape=record]
	edge [fontname=arial fontsize=10]
	task_input [color=green penwidth=3 rank=source shape=oval]
	word_input [color=green penwidth=3 rank=source shape=oval]
	color_input [color=green penwidth=3 rank=source shape=oval]
	color_hidden [color=black penwidth=1 rank=same shape=oval]
	color_input -> color_hidden [label="" arrowhead=normal color=black penwidth=1]
	task_input -> color_hidden [label="" arrowhead=normal color=black penwidth=1]
	word_hidden [color=black penwidth=1 rank=same shape=oval]
	task_input -> word_hidden [label="" arrowhead=normal color=black penwidth=1]
	word_input -> word_hidden [label="" arrowhead=normal color=black penwidth=1]
	output [color=black penwidth=1 rank=same shape=oval]
	color_hidden -> output [label="" arrowhead=normal color=black penwidth=1]
	word_hidden -> output [label="" arrowhead=normal color=black penwidth=1]
	output -> decision [label="" arrowhead=normal color=black penwidth=1]
	decision [color=red penwidth=3 rank=max shape=oval]
	{ rank=source color_input word_input task_input }
	{ rank=sink decision }
	color_input -> color_hidden [arrowhead=none constraint=true style=invis weight=100]
	color_input -> word_hidden [arrowhead=none constraint=true style=invis weight=100]
	color_input -> output [arrowhead=none constraint=true style=invis weight=100]
	color_input -> decision [arrowhead=none constraint=true style=invis weight=100]
	color_hidden -> decision [arrowhead=none constraint=true style=invis weight=100]
	word_input -> decision [arrowhead=none constraint=true style=invis weight=100]
	word_hidden -> decision [arrowhead=none constraint=true style=invis weight=100]
	output -> decision [arrowhead=none constraint=true style=invis weight=100]
	task_input -> decision [arrowhead=none constraint=true style=invis weight=100]
}`;

const NAMES = [
  "task_input",
  "word_input",
  "color_input",
  "color_hidden",
  "word_hidden",
  "output",
  "decision",
];

const mech = (id: string, w = 190, h = 70): Node => ({
  id,
  type: "mechanismNode",
  position: { x: 0, y: 0 },
  data: { label: id },
  measured: { width: w, height: h },
});

async function stroopPlacement(nodes: Node[]) {
  const gv = await Graphviz.load();
  const json = JSON.parse(gv.layout(STROOP_DOT, "json", "dot"));
  return placementFromGraphviz(json, graphSignature(nodes));
}

describe("Like show_graph layout (#19)", () => {
  it("keeps show_graph's rows and left-to-right order", async () => {
    const nodes = NAMES.map((n) => mech(n));
    const laid = applyShowGraphPlacement(nodes, await stroopPlacement(nodes))!;
    const at = (id: string) => laid.find((n) => n.id === id)!.position;

    // Rows, bottom to top: inputs, hidden layers, output, decision.
    const rows = (ids: string[]) => new Set(ids.map((id) => Math.round(at(id).y))).size;
    expect(rows(["task_input", "word_input", "color_input"])).toBe(1);
    expect(rows(["word_hidden", "color_hidden"])).toBe(1);
    expect(at("task_input").y).toBeGreaterThan(at("word_hidden").y);
    expect(at("word_hidden").y).toBeGreaterThan(at("output").y);
    expect(at("output").y).toBeGreaterThan(at("decision").y);

    // show_graph's order along the bottom row and the hidden row.
    expect(at("word_input").x).toBeLessThan(at("task_input").x);
    expect(at("task_input").x).toBeLessThan(at("color_input").x);
    expect(at("word_hidden").x).toBeLessThan(at("color_hidden").x);
  });

  it("scales with Spacing between nodes (#278), boxes still apart", async () => {
    const nodes = NAMES.map((n) => mech(n));
    const placement = await stroopPlacement(nodes);
    const own = scaleFor(nodes, placement).sx;
    const compact = scaleFor(nodes, placement, 0.6).sx;
    const roomy = scaleFor(nodes, placement, 1.4).sx;
    expect(compact).toBeLessThanOrEqual(own);
    expect(roomy).toBeGreaterThan(own);
    // Even compact, neighbouring boxes in a row keep a gap.
    const at = new Map([...placement.nodes].map(([id, o]) => [id, { x: o.x * compact, y: o.y * compact }]));
    const row = ["task_input", "word_input", "color_input"].map((id) => at.get(id)!.x).sort((a, b) => a - b);
    for (let i = 1; i < row.length; i++) expect(row[i] - row[i - 1]).toBeGreaterThanOrEqual(190);
  });

  it("grows the picture until a learned projection's diamond is no larger than show_graph's (#572)", () => {
    // show_graph's diamond 754 by 36 points; PsyNeuView's, its name in the
    // canvas's font inside, 1067 by 51: show_graph's lines just past its tips
    // would run through them unless the picture grows by the larger of
    // 1067 / 754 and 51 / 36.
    const diamond = { id: "P", type: "learnedProjectionNode", position: { x: 0, y: 0 }, data: {}, measured: { width: 1067, height: 51 } } as Node;
    const other = mech("A", 100, 40);
    const placement = {
      signature: "",
      nodes: new Map([["P", { x: 431, y: 100, w: 754, h: 36, shape: "diamond" }], ["A", { x: 431, y: 300, w: 80, h: 36 }]]),
      clusters: new Map(),
      edges: [],
    };
    expect(scaleFor([diamond, other], placement).sx).toBeCloseTo(Math.max(1067 / 754, 51 / 36), 3);
    // Without the diamond, no growth beyond the rows' own need.
    expect(scaleFor([other], placement).sx).toBeLessThan(1.2);
  });

  it("enlarges the picture so no two boxes overlap", async () => {
    const W = 260;
    const H = 90;
    const nodes = NAMES.map((n) => mech(n, W, H));
    const placement = await stroopPlacement(nodes);
    const { sx, sy } = scaleFor(nodes, placement);
    expect(sx).toBeGreaterThan(1);
    expect(sy).toBeGreaterThan(1);

    const laid = applyShowGraphPlacement(nodes, placement)!;
    for (const a of laid) {
      for (const b of laid) {
        if (a.id >= b.id) continue;
        const apart =
          a.position.x + W <= b.position.x + 0.5 ||
          b.position.x + W <= a.position.x + 0.5 ||
          a.position.y + H <= b.position.y + 0.5 ||
          b.position.y + H <= a.position.y + 0.5;
        expect(apart, `${a.id} overlaps ${b.id}`).toBe(true);
      }
    }
  });

  it("keeps a frame's header clear of its members, and of the row above (#71)", () => {
    // show_graph: `top` above cluster EM, which holds `a` over `b`. Its
    // cluster box is snug around the ovals, so the enlarged boxes reach
    // past it.
    const nodes: Node[] = [
      mech("top"),
      { id: "EM", type: "compositionNode", position: { x: 0, y: 0 }, data: { label: "EM" } },
      { ...mech("a"), parentId: "EM" },
      { ...mech("b"), parentId: "EM" },
    ];
    const placement = {
      signature: graphSignature(nodes),
      nodes: new Map([
        ["top", { x: 100, y: 20, w: 60, h: 36 }],
        ["a", { x: 100, y: 100, w: 60, h: 36 }],
        ["b", { x: 100, y: 180, w: 60, h: 36 }],
      ]),
      clusters: new Map([["EM", { x: 62, y: 74, w: 76, h: 132 }]]),
      edges: [],
    };
    const laid = applyShowGraphPlacement(nodes, placement)!;
    const get = (id: string) => laid.find((n) => n.id === id)!;
    const frame = get("EM");
    const fw = frame.style!.width as number;
    const fh = frame.style!.height as number;
    for (const id of ["a", "b"]) {
      const { x, y } = get(id).position; // relative to the frame
      expect(y, `${id} reaches into the header`).toBeGreaterThanOrEqual(30);
      expect(x).toBeGreaterThanOrEqual(10);
      expect(x + 190).toBeLessThanOrEqual(fw - 10);
      expect(y + 70).toBeLessThanOrEqual(fh - 10);
    }
    expect(get("top").position.y + 70).toBeLessThanOrEqual(frame.position.y);
  });

  it("declines a layout computed for a different graph", async () => {
    const placement = await stroopPlacement(NAMES.map((n) => mech(n)));
    const other = ["a", "b", "c"].map((n) => mech(n));
    expect(applyShowGraphPlacement(other, placement)).toBeNull();
  });
});

// The projections PsyNeuView draws for the Stroop model, as edges.
const STROOP_EDGES: [string, string][] = [
  ["color_input", "color_hidden"],
  ["task_input", "color_hidden"],
  ["task_input", "word_hidden"],
  ["word_input", "word_hidden"],
  ["color_hidden", "output"],
  ["word_hidden", "output"],
  ["output", "decision"],
];
const edgesOf = (pairs: [string, string][]): Edge[] =>
  pairs.map(([source, target], i) => ({ id: `e${i}-${source}-${target}`, source, target }));

describe("Like show_graph edges (#23)", () => {
  it("keeps show_graph's drawn edges, not the invisible ones that steer its layout", async () => {
    const nodes = NAMES.map((n) => mech(n));
    const placement = await stroopPlacement(nodes);
    expect(placement.edges).toHaveLength(7);
    expect(placement.edges.map((e) => `${e.tail}>${e.head}`).sort()).toEqual(
      STROOP_EDGES.map(([a, b]) => `${a}>${b}`).sort(),
    );
    for (const e of placement.edges) {
      expect((e.spline.length - 1) % 3).toBe(0); // a cubic Bézier chain
      expect(e.tip).toBeDefined();
    }
  });

  it("gives every matched edge a course from its source oval to its target oval", async () => {
    const nodes = NAMES.map((n) => mech(n));
    const edges = edgesOf(STROOP_EDGES);
    const placed = applyShowGraphPlacementWithCurves(nodes, edges, await stroopPlacement(nodes))!;
    const box = (id: string) => {
      const n = placed.nodes.find((x) => x.id === id)!;
      return { x: n.position.x, y: n.position.y, w: 190, h: 70 };
    };
    // On the oval that fills the box: (dx/rx)² + (dy/ry)² ≈ 1.
    const onEdge = (p: { x: number; y: number }, b: { x: number; y: number; w: number; h: number }) => {
      const rx = b.w / 2, ry = b.h / 2;
      const dx = (p.x - b.x - rx) / rx, dy = (p.y - b.y - ry) / ry;
      return Math.abs(dx * dx + dy * dy - 1) < 0.02;
    };
    for (const e of edges) {
      const c = placed.curves[e.id];
      expect(c, e.id).toBeDefined();
      expect(onEdge(c.points[0], box(e.source)), `${e.id} starts on its source`).toBe(true);
      expect(onEdge(c.points[c.points.length - 1], box(e.target)), `${e.id} ends on its target`).toBe(true);
      // BT: show_graph draws upward, so every Stroop edge rises.
      expect(c.points[c.points.length - 1].y).toBeLessThan(c.points[0].y);
      expect(curveFits(c, box(e.source), box(e.target))).toBe(true);
      expect(piecesPath(c.pieces)).toMatch(/^M [-\d.]+ [-\d.]+( C [-\d. ]+)+$/);
    }
  });

  it("leaves edges show_graph doesn't draw to normal routing", async () => {
    const nodes = NAMES.map((n) => mech(n));
    const extra = edgesOf([...STROOP_EDGES, ["decision", "task_input"]]);
    const placed = applyShowGraphPlacementWithCurves(nodes, extra, await stroopPlacement(nodes))!;
    expect(Object.keys(placed.curves)).toHaveLength(7);
    expect(placed.curves[extra[7].id]).toBeUndefined();
  });

  it("stops fitting once a node moves", () => {
    const curve = { pieces: [], points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], source: { x: 10, y: 20 }, target: { x: 30, y: 40 } };
    expect(curveFits(curve, { x: 10.4, y: 20 }, { x: 30, y: 40 })).toBe(true);
    expect(curveFits(curve, { x: 60, y: 20 }, { x: 30, y: 40 })).toBe(false);
    expect(curveFits(curve, undefined, { x: 30, y: 40 })).toBe(false);
  });

  // #416: show_graph's Bézier pieces are drawn exactly, only cut at the outlines.
  const at = ([p0, p1, p2, p3]: Cubic, t: number) => {
    const u = 1 - t;
    return {
      x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
      y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
    };
  };

  it("splits a Bézier piece into two that trace the same curve", () => {
    const c: Cubic = [{ x: 0, y: 0 }, { x: 40, y: 90 }, { x: 120, y: -30 }, { x: 160, y: 60 }];
    const [a, b] = splitCubic(c, 0.3);
    for (const t of [0, 0.25, 0.5, 1]) {
      expect(at(a, t).x).toBeCloseTo(at(c, 0.3 * t).x, 6);
      expect(at(b, t).y).toBeCloseTo(at(c, 0.3 + 0.7 * t).y, 6);
    }
  });

  it("cuts a course at the ovals, keeping the pieces between exactly", () => {
    const source = { x: 0, y: 0, w: 40, h: 20 };
    const target = { x: 100, y: 200, w: 40, h: 20 };
    const spline = [
      { x: 20, y: 10 }, { x: 20, y: 60 }, { x: 80, y: 60 }, { x: 80, y: 100 },
      { x: 80, y: 140 }, { x: 120, y: 160 }, { x: 120, y: 200 },
    ];
    const pieces = coursePieces(spline, { x: 120, y: 210 }); // two pieces and the tip
    expect(pieces).toHaveLength(3);
    const cut = cutToOutlines(pieces, source, target)!;
    // The tip's piece is inside the target oval, so it goes.
    expect(cut).toHaveLength(2);
    // Starts on the source oval, ends on the target oval.
    const onOval = (p: { x: number; y: number }, b: typeof source) =>
      ((p.x - b.x - b.w / 2) / (b.w / 2)) ** 2 + ((p.y - b.y - b.h / 2) / (b.h / 2)) ** 2;
    expect(onOval(cut[0][0], source)).toBeCloseTo(1, 3);
    expect(onOval(cut[1][3], target)).toBeCloseTo(1, 3);
    // Each cut piece lies on the piece it was cut from.
    for (const [i, c] of cut.entries()) {
      for (const t of [0.25, 0.5, 0.75]) {
        const p = at(c, t);
        let nearest = Infinity;
        for (let k = 0; k <= 2000; k++) {
          const q = at(pieces[i], k / 2000);
          nearest = Math.min(nearest, Math.hypot(p.x - q.x, p.y - q.y));
        }
        expect(nearest).toBeLessThan(0.1);
      }
    }
    // Nothing left outside both: no course.
    expect(cutToOutlines(pieces, source, { x: -100, y: -100, w: 400, h: 400 })).toBeNull();
  });

  it("cuts at an octagon's outline, outside the oval", () => {
    const box = { x: 0, y: 0, w: 40, h: 40 };
    const target = { x: 0, y: 300, w: 40, h: 40 };
    // Leaving towards the octagon's corner at 22.5°, where it reaches 8% past the oval.
    const pieces = coursePieces([{ x: 20, y: 20 }, { x: 120, y: 61.4 }, { x: 120, y: 61.4 }, { x: 20, y: 300 }]);
    const oval = cutToOutlines(pieces, box, target, "oval")!;
    const octagon = cutToOutlines(pieces, box, target, "octagon")!;
    const r = (p: { x: number; y: number }) => Math.hypot(p.x - 20, p.y - 20);
    expect(r(oval[0][0])).toBeCloseTo(20, 2);
    expect(r(octagon[0][0])).toBeGreaterThan(21); // the octagon's corner reaches further
  });

  it("leads a course that stops short of an outline in from it", () => {
    const source = { x: 0, y: 0, w: 10, h: 10 };
    const target = { x: 0, y: 40, w: 10, h: 10 };
    const short = coursePieces([15, 18, 22, 25].map((y) => ({ x: 5, y }))); // touches neither
    const cut = cutToOutlines(short, source, target)!;
    expect(cut).toHaveLength(3);
    expect(cut[0][0]).toEqual({ x: 5, y: expect.closeTo(10, 3) });
    expect(cut[2][3]).toEqual({ x: 5, y: expect.closeTo(40, 3) });
  });

  it("simplifies a straight run to its ends, and grabs a curve by its turning points", () => {
    const straight = [0, 1, 2, 3, 4].map((i) => ({ x: i * 10, y: i * 10 }));
    expect(simplify(straight)).toEqual([straight[0], straight[4]]);
    const elbow = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 100, y: 100 }];
    expect(curveBends(elbow)).toEqual([{ x: 100, y: 0 }]);
    expect(curveBends(straight)).toEqual([{ x: 20, y: 20 }]); // nearly straight: its middle
  });
});

describe("where the separation expects the self-loops (#771)", () => {
  it("is where the canvas draws them: on the right, though the node's neighbor is there", () => {
    // Two recurrent nodes side by side, joined by an arc over the top and one
    // underneath, as the horse race's COLORS HIDDEN and RESPONSE are.
    const solid = [
      { id: "A", x: 0, y: 0, w: 160, h: 160, shape: "circle" as const },
      { id: "B", x: 220, y: 20, w: 120, h: 120, shape: "circle" as const },
    ];
    const boxes = new Map(solid.map((b) => [b.id, b]));
    const edges = [
      { id: "aa", source: "A", target: "A" },
      { id: "ab", source: "A", target: "B" },
      { id: "ba", source: "B", target: "A" },
    ] as Edge[];
    const courses = ["M 140 25 C 170 -5 215 -5 240 35", "M 240 125 C 215 165 170 165 140 135"].map((d) => pathPoints(d, 4));
    const loops = selfLoopLines(edges, { boxes }, courses, solid, 8);
    expect(loops).toHaveLength(1);
    expect(Math.max(...loops[0].map((p) => p.x))).toBeGreaterThan(160 + 15);
    expect(Math.min(...loops[0].map((p) => p.x))).toBeGreaterThan(80);

    // The same loop the canvas places, given the same lines and nodes.
    const drawn = placeSelfLoop({ cx: 80, cy: 80, a: 80, b: 80 }, courses, undefined, [{ x: 212, y: 12, w: 136, h: 136 }]);
    const [first, last] = [loops[0][0], loops[0][loops[0].length - 1]];
    expect(Math.hypot(first.x - drawn.start.x, first.y - drawn.start.y)).toBeLessThan(0.01);
    expect(Math.hypot(last.x - drawn.end.x, last.y - drawn.end.y)).toBeLessThan(0.01);
  });
});

describe("Like show_graph with learning on a nested model (#72)", () => {
  // show_graph's answers for a model `M` with a nested composition `EM`:
  // without learning, EM as a box; with learning, only the PyTorch picture,
  // flat, which the backend marks with a note.
  const PLAIN = `digraph M {
    graph [rankdir=BT]
    a [shape=oval]
    subgraph cluster_EM { graph [label=EM] x [shape=oval] y [shape=oval] x -> y }
    a -> x
  }`;
  const PYTORCH = `digraph M {
    graph [rankdir=BT]
    a [shape=oval] x [shape=oval] y [shape=oval]
    a -> x x -> y
  }`;
  const NOTE = "show_graph shows learning for 'M', which has a nested composition, only as its PyTorch picture.";

  function answering() {
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      const learning = JSON.parse(init.body).options.show_learning;
      return new Response(JSON.stringify(learning ? { dot: PYTORCH, note: NOTE } : { dot: PLAIN }));
    });
  }
  afterEach(() => vi.unstubAllGlobals());

  const req: ShowGraphRequest = {
    filePath: "/m.py",
    compositionName: "M",
    options: { show_controller: true, show_learning: true, show_cim: false, show_nested: "nested" },
  };

  it("follows show_graph without learning when the canvas shows the nested composition open", async () => {
    answering();
    const nodes: Node[] = [
      mech("a"),
      { id: "EM", type: "compositionNode", position: { x: 0, y: 0 }, data: { label: "EM" } },
      { ...mech("x"), parentId: "EM" },
      { ...mech("y"), parentId: "EM" },
    ];
    const placement = await computeShowGraphPlacement(req, nodes);
    expect(placement.clusters.has("EM")).toBe(true);
    expect(placement.note).toMatch(/without learning/);
  });

  it("follows the PyTorch picture when the canvas has no frame to fit", async () => {
    answering();
    const placement = await computeShowGraphPlacement(req, ["a", "x", "y"].map((n) => mech(n)));
    expect(placement.clusters.size).toBe(0);
    expect(placement.note).toMatch(/follows that picture/);
  });
});

describe("Like show_graph edges into an open frame (#73)", () => {
  // nested_compositions: outer_a -> [inner_comp: inner_x -> inner_y] -> outer_b.
  // show_graph draws the two outer projections to and from the members.
  const DOT = `digraph outer_comp {
    graph [rankdir=BT]
    outer_a [shape=oval] outer_b [shape=oval]
    subgraph cluster_inner_comp { graph [label=inner_comp] inner_x [shape=oval] inner_y [shape=oval] inner_x -> inner_y }
    outer_a -> inner_x
    inner_y -> outer_b
  }`;
  const nodes: Node[] = [
    mech("outer_a"),
    mech("outer_b"),
    { id: "inner_comp", type: "compositionNode", position: { x: 0, y: 0 }, data: { label: "inner_comp" } },
    { ...mech("inner_x"), parentId: "inner_comp" },
    { ...mech("inner_y"), parentId: "inner_comp" },
  ];
  // PsyNeuView ends the outer projections at the frame's interface ports.
  const edges: Edge[] = [
    { id: "in", source: "outer_a", target: "inner_comp", targetHandle: "INPUT_CIM_inner_x_InputPort-0" },
    { id: "inner", source: "inner_x", target: "inner_y" },
    { id: "out", source: "inner_comp", sourceHandle: "OUTPUT_CIM_inner_y_RESULT", target: "outer_b" },
  ];

  it("names the member a frame's port carries to or from, however deep", () => {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    expect(memberAtPort("inner_comp", "INPUT_CIM_inner_x_InputPort-0", "INPUT_CIM_", byId, nodes)).toBe("inner_x");
    expect(memberAtPort("inner_comp", "OUTPUT_CIM_inner_y_RESULT", "OUTPUT_CIM_", byId, nodes)).toBe("inner_y");
    expect(memberAtPort("outer_a", "RESULT", "OUTPUT_CIM_", byId, nodes)).toBe("outer_a");
    // PsyNeuLink names a port of a frame within a frame after the inner one's.
    const deep: Node[] = [
      { id: "mid", type: "compositionNode", position: { x: 0, y: 0 }, data: {} },
      { id: "inner", type: "compositionNode", position: { x: 0, y: 0 }, data: {}, parentId: "mid" },
      { ...mech("x"), parentId: "inner" },
    ];
    const deepById = new Map(deep.map((n) => [n.id, n]));
    expect(memberAtPort("mid", "INPUT_CIM_inner_INPUT_CIM_x_InputPort-0", "INPUT_CIM_", deepById, deep)).toBe("x");
  });

  it("draws them along show_graph's course, to and from the member", async () => {
    const gv = await Graphviz.load();
    const placement = placementFromGraphviz(JSON.parse(gv.layout(DOT, "json", "dot")), graphSignature(nodes));
    const { nodes: laid, curves } = applyShowGraphPlacementWithCurves(nodes, edges, placement)!;
    expect(Object.keys(curves).sort()).toEqual(["in", "inner", "out"]);
    expect(curves.in.ends).toEqual(["outer_a", "inner_x"]);
    expect(curves.out.ends).toEqual(["inner_y", "outer_b"]);

    // The course ends on inner_x's box, inside the frame, not at the frame's edge.
    const frame = laid.find((n) => n.id === "inner_comp")!;
    const x = laid.find((n) => n.id === "inner_x")!;
    const xAbs = { x: frame.position.x + x.position.x, y: frame.position.y + x.position.y };
    const end = curves.in.points[curves.in.points.length - 1];
    expect(end.x).toBeGreaterThanOrEqual(xAbs.x - 1);
    expect(end.x).toBeLessThanOrEqual(xAbs.x + 190 + 1);
    expect(end.y).toBeGreaterThanOrEqual(xAbs.y - 1);
    expect(end.y).toBeLessThanOrEqual(xAbs.y + 70 + 1);

    // It holds while the member stays put, and lets go once it moves.
    const at = (p: { x: number; y: number }) => p;
    const pos = (id: string) => (id === "inner_x" ? xAbs : undefined);
    const fPos = { x: frame.position.x, y: frame.position.y };
    const aPos = at(laid.find((n) => n.id === "outer_a")!.position);
    expect(curveFits(curves.in, aPos, fPos, pos)).toBe(true);
    expect(curveFits(curves.in, aPos, fPos, () => ({ x: xAbs.x + 50, y: xAbs.y }))).toBe(false);
  });
});

describe("a model switch and the show_graph layout (#386)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const opts = { show_controller: true, show_learning: false, show_cim: false, show_nested: "nested" as const };
  const nodes = ["COLOR INPUT", "RESPONSE"].map((n) => mech(n));
  const dot = (name: string) => `digraph ${name} { graph [rankdir=BT] "COLOR INPUT" [shape=oval] RESPONSE [shape=oval] "COLOR INPUT" -> RESPONSE }`;

  it("keys a layout by its file, so models sharing node names don't share one", () => {
    // Cohen & Huston 1994 and the conflict-monitoring model name every node alike.
    const a = placementKey(nodes, { filePath: "/m/Cohen_Huston1994.py", compositionName: "c", options: opts });
    const b = placementKey(nodes, { filePath: "/m/Botvinick.py", compositionName: "c", options: opts });
    expect(a).not.toBe(b);
  });

  it("a slower answer for the model before a switch does not become the layout in use", async () => {
    const answers: Record<string, (r: Response) => void> = {};
    vi.stubGlobal("fetch", (_url: string, init: { body: string }) => {
      const file = JSON.parse(init.body).file_path as string;
      return new Promise<Response>((r) => { answers[file] = r; });
    });
    const before = computeShowGraphPlacement({ filePath: "/m/old.py", compositionName: "c", options: opts }, nodes);
    const after = computeShowGraphPlacement({ filePath: "/m/new.py", compositionName: "c", options: opts }, nodes);
    await vi.waitFor(() => expect(Object.keys(answers)).toHaveLength(2));
    answers["/m/new.py"](new Response(JSON.stringify({ dot: dot("new") })));
    const placed = await after;
    answers["/m/old.py"](new Response(JSON.stringify({ dot: dot("old") })));
    await before;
    expect(getShowGraphPlacement()).toBe(placed);
    expect(placed.signature).toContain("/m/new.py");
  });
});

describe("knownSize reads a drawn box only for the same kind of node (#488)", () => {
  // The page with EM drawn open, as a frame: a box of class
  // react-flow__node-compositionNode with data-id "EM".
  const page = (drawn: { type: string; id: string; w: number; h: number }[]) => {
    vi.stubGlobal("CSS", { escape: (s: string) => s });
    vi.stubGlobal("document", {
      querySelector: (selector: string) => {
        const hit = drawn.find((d) =>
          selector === `.react-flow__node-${d.type}[data-id="${d.id}"]` ||
          selector === `.react-flow__node[data-id="${d.id}"]`,
        );
        return hit ? { offsetWidth: hit.w, offsetHeight: hit.h } : null;
      },
    });
  };
  afterEach(() => vi.unstubAllGlobals());

  it("doesn't give a folded node the size of the open frame of the same name still on the page", () => {
    page([{ type: "compositionNode", id: "EM", w: 1840, h: 1196 }]);
    const folded = { id: "EM", type: "mechanismNode", position: { x: 0, y: 0 }, data: {} } as Node;
    expect(knownSize(folded)).toEqual({ w: undefined, h: undefined });
  });

  it("reads the size of the node drawn as that node", () => {
    page([
      { type: "compositionNode", id: "EM", w: 1840, h: 1196 },
      { type: "mechanismNode", id: "EM", w: 120, h: 80 },
    ]);
    const folded = { id: "EM", type: "mechanismNode", position: { x: 0, y: 0 }, data: {} } as Node;
    expect(knownSize(folded)).toEqual({ w: 120, h: 80 });
  });
});
