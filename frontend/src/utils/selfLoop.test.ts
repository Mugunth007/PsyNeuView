import { describe, expect, it } from "vitest";
import { LOOP_REACH, loopContact, loopReachFor, pathPoints, placeSelfLoop, selfLoopGeometry, selfLoopSide } from "./selfLoop";

// #425: a node's projection to itself is a loop on the node.
const oval = { cx: 100, cy: 100, a: 40, b: 40 };

describe("a self-loop", () => {
  it("goes on the right, as Graphviz puts it, when nothing else is there", () => {
    expect(selfLoopSide(oval, [])).toBe(0);
    // Arrows above and below (a bottom-to-top layout): the right is free.
    expect(selfLoopSide(oval, [{ x: 100, y: 0 }, { x: 100, y: 200 }])).toBe(0);
  });

  it("stays on the right when the nearest arrow there is clear of it (Gilzenrat's RESPONSE)", () => {
    // LC's control projection comes in 60° below the right.
    expect(selfLoopSide(oval, [{ x: 100, y: 300 }, { x: 100 + 100, y: 100 + 173 }])).toBe(0);
  });

  it("moves off the right when another arrow leaves there", () => {
    expect(selfLoopSide(oval, [{ x: 300, y: 100 }])).toBe(Math.PI);
    // Gilzenrat's DECISION LAYER: an arrow up and to the right, others above and below: the left.
    expect(selfLoopSide(oval, [{ x: 300, y: 10 }, { x: 100, y: -200 }, { x: 100, y: 300 }])).toBe(Math.PI);
    // Left and right both taken (a left-to-right layout): below.
    expect(selfLoopSide(oval, [{ x: 300, y: 100 }, { x: -100, y: 100 }])).toBe(Math.PI / 2);
  });

  it("leaves and comes back at two different points on the outline, and reaches out from the node", () => {
    const loop = selfLoopGeometry(oval, 0);
    expect(Math.hypot(loop.start.x - loop.end.x, loop.start.y - loop.end.y)).toBeGreaterThan(20);
    for (const p of [loop.start, loop.end]) {
      expect(Math.hypot(p.x - oval.cx, p.y - oval.cy)).toBeCloseTo(40, 5);
      expect(p.x).toBeGreaterThan(oval.cx);
    }
    expect(loop.apex.x).toBeGreaterThan(oval.cx + oval.a + 20);
    expect(loop.path.startsWith(`M ${loop.start.x} ${loop.start.y} C`)).toBe(true);
  });

  it("ends on the node's drawn outline", () => {
    const bare = selfLoopGeometry(oval, Math.PI);
    const loop = selfLoopGeometry(oval, Math.PI, (p) => ({ x: p.x - 5, y: p.y }));
    expect(loop.start.x).toBeCloseTo(bare.start.x - 5, 6);
    expect(loop.end.x).toBeCloseTo(bare.end.x - 5, 6);
    expect(loop.apex.x).toBeCloseTo(bare.apex.x - 5, 6);
  });
});

// #464: a self-loop must never lie on another line, even one that only
// passes close by its node (Botvinick's RESPONSE and WORD HIDDEN).
describe("a self-loop placed clear of the lines drawn near it", () => {
  const vline = (x: number) => pathPoints(`M ${x} -200 L ${x} 400`);
  const hline = (y: number) => pathPoints(`M -200 ${y} L 400 ${y}`);
  const touches = (loop: { path: string }, lines: { x: number; y: number }[][]) =>
    loopContact(pathPoints(loop.path, 3), lines).onLines;

  it("reads the app's paths: lines, quadratic and cubic pieces", () => {
    const pts = pathPoints("M 0 0 L 10 0 Q 20 0 20 10 C 20 20 30 30 40 40", 2);
    expect(pts[0]).toEqual({ x: 0, y: 0 });
    expect(pts[pts.length - 1]).toEqual({ x: 40, y: 40 });
    for (let i = 1; i < pts.length; i++) {
      expect(Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)).toBeLessThan(4);
    }
  });

  it("stays on the right, where Graphviz puts it, when nothing runs there", () => {
    const loop = placeSelfLoop(oval, [vline(100)]); // a line straight through, top to bottom
    expect(loop.side).toBe(0);
    expect(loop.size).toBe(1);
    expect(touches(loop, [vline(100)])).toBe(0);
  });

  it("moves off a side a passing line runs along, though the line doesn't touch the node", () => {
    // A line passing 20 units right of the node's outline: the usual loop on the right would cross it.
    const passing = [vline(160)];
    expect(touches(selfLoopGeometry(oval, 0), passing)).toBeGreaterThan(0);
    const loop = placeSelfLoop(oval, passing);
    expect(loop.side).toBe(Math.PI);
    expect(touches(loop, passing)).toBe(0);
  });

  it("finds a free side when three are taken", () => {
    const lines = [vline(160), vline(40), hline(160)];
    const loop = placeSelfLoop(oval, lines);
    expect(loop.side).toBe(-Math.PI / 2);
    expect(touches(loop, lines)).toBe(0);
  });

  it("takes a smaller loop when that is what fits", () => {
    // Lines close round the node on all eight sides, 27 units off its outline:
    // a usual loop reaches 22 and must stay 8 clear, so only a smaller one fits.
    const d = 67 * Math.SQRT2;
    const lines = [
      vline(167), vline(33), hline(33), hline(167),
      pathPoints(`M -100 ${300 + d} L ${300 + d} -100`), pathPoints(`M -200 ${400 - d} L ${400 - d} -200`), // x + y = 200 ± d
      pathPoints(`M ${d - 200} -200 L ${d + 400} 400`), pathPoints(`M -200 ${d - 200} L 400 ${d + 400}`), // x − y = ±d
    ];
    for (const side of [0, Math.PI, Math.PI / 2, -Math.PI / 2, Math.PI / 4, (3 * Math.PI) / 4, -Math.PI / 4, (-3 * Math.PI) / 4]) {
      expect(touches(selfLoopGeometry(oval, side), lines)).toBeGreaterThan(0);
    }
    const loop = placeSelfLoop(oval, lines);
    expect(touches(loop, lines)).toBe(0);
    expect(loop.size).toBeLessThan(1);
  });

  it("tries a smaller loop on the right before any other side (#771: COLORS HIDDEN in the horse race)", () => {
    // Nothing anywhere but a node on the right, 2 units too near for the
    // usual loop: every other side is free at full size.
    const box = { x: oval.cx + oval.a + LOOP_REACH - 2, y: 40, w: 100, h: 120 };
    expect(loopContact(pathPoints(selfLoopGeometry(oval, 0).path, 3), [], [box]).inNodes).toBeGreaterThan(0);
    const loop = placeSelfLoop(oval, [], undefined, [box]);
    expect(loop.side).toBe(0);
    expect(loop.size).toBe(0.8);
    expect(loopContact(pathPoints(loop.path, 3), [], [box]).inNodes).toBe(0);
    // A line there does the same.
    const line = [vline(oval.cx + oval.a + LOOP_REACH + 5)];
    expect(placeSelfLoop(oval, line)).toMatchObject({ side: 0, size: 0.8 });
  });

  it("goes to another side when even the smaller loop would run along other lines (TASK in the horse race)", () => {
    // Two lines leaving to the right, one above and one below the middle.
    const lines = [pathPoints("M 137 85 L 300 80"), pathPoints("M 137 115 L 300 120")];
    for (const size of [1, 0.8]) expect(touches(selfLoopGeometry(oval, 0, undefined, size), lines)).toBeGreaterThan(0);
    const loop = placeSelfLoop(oval, lines);
    expect(loop.side).toBe(Math.PI);
    expect(loop.size).toBe(1);
    expect(touches(loop, lines)).toBe(0);
  });

  it("keeps out of other nodes", () => {
    const box = { x: 145, y: 60, w: 100, h: 80 }; // a node just to the right
    const loop = placeSelfLoop(oval, [], undefined, [box]);
    expect(loop.side).not.toBe(0);
    expect(loopContact(pathPoints(loop.path, 3), [], [box]).inNodes).toBe(0);
  });

  it("with no side free, takes the one that touches least", () => {
    // Crowded all round: a grid of lines 30 units apart.
    const lines = [-40, -10, 20, 50, 80, 110, 140, 170, 200, 230, 260].flatMap((v) => [vline(v), hline(v)]);
    const loop = placeSelfLoop(oval, lines);
    const least = Math.min(
      ...[1, 0.8, 1.3].flatMap((size) =>
        [0, Math.PI, Math.PI / 2, -Math.PI / 2, Math.PI / 4, (3 * Math.PI) / 4, -Math.PI / 4, (-3 * Math.PI) / 4].map((side) =>
          touches(selfLoopGeometry(oval, side, undefined, size), lines),
        ),
      ),
    );
    expect(touches(loop, lines)).toBeCloseTo(least, 6);
  });
});

// #597: a loop travels downward by default (leaves high, comes back low, the
// arrowhead pointing down); the setting turns it upward. Where it sits doesn't change.
describe("a self-loop's direction", () => {
  const tall = { cx: 100, cy: 100, a: 60, b: 30 };
  it("leaves at the higher point and comes back at the lower, on either side", () => {
    for (const side of [0, Math.PI, Math.PI / 4, (3 * Math.PI) / 4]) {
      const loop = selfLoopGeometry(tall, side);
      expect(loop.start.y).toBeLessThan(loop.end.y);
      // The path runs from start to end, so the arrowhead at its end points down.
      expect(loop.path.startsWith(`M ${loop.start.x} ${loop.start.y} C`)).toBe(true);
      expect(loop.path.endsWith(`${loop.end.x} ${loop.end.y}`)).toBe(true);
    }
  });

  it("upward reverses it, in the same place", () => {
    for (const side of [0, Math.PI]) {
      const down = selfLoopGeometry(tall, side, undefined, 1, "down");
      const up = selfLoopGeometry(tall, side, undefined, 1, "up");
      expect(up.start).toEqual(down.end);
      expect(up.end).toEqual(down.start);
      expect(up.apex.x).toBeCloseTo(down.apex.x, 6);
      expect(up.apex.y).toBeCloseTo(down.apex.y, 6);
    }
  });

  it("a placed loop keeps the side show_graph gives it and travels the chosen way", () => {
    const down = placeSelfLoop(tall, [pathPoints("M 100 -200 L 100 400")]);
    expect(down.side).toBe(0);
    expect(down.start.y).toBeLessThan(down.end.y);
    const up = placeSelfLoop(tall, [pathPoints("M 100 -200 L 100 400")], undefined, [], "up");
    expect(up.side).toBe(0);
    expect(up.start.y).toBeGreaterThan(up.end.y);
  });

  it("falls back to another side only where the usual one would hide something, and keeps its direction there", () => {
    // A line rising past the node's right (a Bottom-Up layout's input line): the loop moves to the left.
    const loop = placeSelfLoop(tall, [pathPoints("M 175 400 L 175 -200")]);
    expect(loop.side).toBe(Math.PI);
    expect(loop.start.y).toBeLessThan(loop.end.y);
  });

  it("never sits inside a node to keep off a line: nothing hidden comes first", () => {
    // A node hard by the right and lines crowding every other side: the
    // loop may lie on a line, but never in the node.
    const box = { x: 165, y: 40, w: 200, h: 120 };
    const lines = [-40, -10, 20, 50, 80, 110, 140, 170, 200, 230, 260].flatMap((v) => [
      pathPoints(`M ${v} -200 L ${v} 400`), pathPoints(`M -200 ${v} L 160 ${v}`),
    ]);
    const loop = placeSelfLoop(tall, lines, undefined, [box]);
    expect(loopContact(pathPoints(loop.path, 3), [], [box]).inNodes).toBe(0);
  });
});

describe("a self-loop's place doesn't depend on its direction", () => {
  it("scores the same either way round, so the setting never moves it", () => {
    const tall = { cx: 100, cy: 100, a: 60, b: 30 };
    // A line arriving at the node's lower right, as in a Bottom-Up layout.
    const lines = [pathPoints("M 150 400 L 150 125"), pathPoints("M 240 60 L 400 60")];
    const down = placeSelfLoop(tall, lines, undefined, [], "down");
    const up = placeSelfLoop(tall, lines, undefined, [], "up");
    expect(up.side).toBe(down.side);
    expect(up.size).toBe(down.size);
    expect(up.apex.x).toBeCloseTo(down.apex.x, 6);
    expect(up.apex.y).toBeCloseTo(down.apex.y, 6);
  });
});

// #771: Graphviz draws every self-loop 18 points out and about 46 tall, whatever the node.
describe("a self-loop's size", () => {
  const circle = (r: number) => ({ cx: 0, cy: 0, a: r, b: r });
  const reachOf = (r: number, size = 1) => selfLoopGeometry(circle(r), 0, undefined, size).apex.x - r;

  it("reaches the same distance out from every node, as show_graph's does", () => {
    for (const r of [34, 44, 63, 83, 140]) expect(reachOf(r)).toBeCloseTo(LOOP_REACH, 6);
    expect(LOOP_REACH / 18).toBeCloseTo(1.2, 1);
  });

  it("is about show_graph's share of the radius on the horse race's nodes", () => {
    // Node radius here, and show_graph's reach as a share of its own radius.
    for (const [r, share] of [[83, 0.23], [63, 0.32], [80, 0.24], [44, 0.53]]) {
      expect(Math.abs(reachOf(r) / r - share)).toBeLessThan(0.06);
    }
  });

  it("opens the same height on every node but the smallest, whose ends stay apart on its side", () => {
    const height = (r: number) => {
      const l = selfLoopGeometry(circle(r), 0);
      return l.end.y - l.start.y;
    };
    for (const r of [44, 63, 83, 140]) expect(height(r)).toBeCloseTo(56, 6);
    expect(height(20)).toBeGreaterThan(20);
    expect(height(20)).toBeLessThan(40);
  });

  it("scales whole: a smaller one reaches and opens less", () => {
    const [full, small] = [1, 0.8].map((size) => selfLoopGeometry(circle(80), 0, undefined, size));
    expect(reachOf(80, 0.8)).toBeCloseTo(0.8 * LOOP_REACH, 6);
    expect((small.end.y - small.start.y) / (full.end.y - full.start.y)).toBeCloseTo(0.8, 6);
  });

  it("keeps its ends on the outline of an oval, on every side", () => {
    const o = { cx: 10, cy: 20, a: 90, b: 35 };
    for (let k = 0; k < 8; k++) {
      const l = selfLoopGeometry(o, (k * Math.PI) / 4);
      for (const p of [l.start, l.end]) expect(Math.hypot((p.x - 10) / 90, (p.y - 20) / 35)).toBeCloseTo(1, 6);
      expect(Math.hypot(l.start.x - l.end.x, l.start.y - l.end.y)).toBeGreaterThan(20);
    }
  });

  it("grows for an arrowhead that would cover it (a thick line), and never shrinks", () => {
    expect(loopReachFor(20)).toBe(LOOP_REACH); // the default arrowhead
    expect(loopReachFor(10)).toBe(LOOP_REACH);
    expect(loopReachFor(40)).toBe(2 * LOOP_REACH); // lines 4 px wide
    const [usual, thick] = [20, 40].map((head) => placeSelfLoop(circle(80), [], undefined, [], "down", loopReachFor(head)));
    expect(thick.apex.x - 80).toBeCloseTo(2 * LOOP_REACH, 6);
    // Only its reach grows: it opens no wider, so it still fits between the node's lines.
    expect(thick.start).toEqual(usual.start);
    expect(thick.end).toEqual(usual.end);
  });
});
