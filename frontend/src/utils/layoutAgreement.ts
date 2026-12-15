/**
 * How closely a drawn graph agrees with show_graph's picture of it (#34).
 *
 * Compares where PsyNeuView drew each node with where show_graph (Graphviz,
 * on show_graph's own description) puts the node of the same name. Only
 * relations are compared — which node is above, below or level with which,
 * and which is left of which in a row — so the two pictures' different sizes
 * and scales don't matter.
 *
 * Both inputs are node centers with y growing downward, in any units.
 */

export interface Center {
  x: number;
  y: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Agreement {
  /** Nodes drawn on the canvas. */
  nodes: number;
  /** Of those, how many show_graph also draws. */
  matched: number;
  /** Canvas nodes show_graph doesn't draw. */
  unmatched: string[];
  /** Pairs of matched nodes whose vertical relation (above, level, below) agrees. */
  rows: { agree: number; pairs: number };
  /** Pairs on one show_graph row whose left/right order agrees. */
  order: { agree: number; pairs: number };
  /** Pairs of canvas boxes that overlap. */
  overlaps: [string, string][];
}

// show_graph's ranks share a y exactly; PsyNeuView centers come from them by
// one scale, plus rounding to whole pixels.
const LEVEL_REF = 0.5;
const LEVEL_DRAWN = 2;

const relation = (a: number, b: number, tol: number) => (Math.abs(a - b) <= tol ? 0 : Math.sign(b - a));

/**
 * Compare `drawn` (canvas boxes, top-left + size) with `reference`
 * (show_graph's node centers), by name.
 */
export function measureAgreement(drawn: Map<string, Box>, reference: Map<string, Center>): Agreement {
  const names = [...drawn.keys()];
  const matched = names.filter((n) => reference.has(n));
  const center = (b: Box): Center => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

  const rows = { agree: 0, pairs: 0 };
  const order = { agree: 0, pairs: 0 };
  for (let i = 0; i < matched.length; i++) {
    for (let j = i + 1; j < matched.length; j++) {
      const [ra, rb] = [reference.get(matched[i])!, reference.get(matched[j])!];
      const [da, db] = [center(drawn.get(matched[i])!), center(drawn.get(matched[j])!)];
      const vRef = relation(ra.y, rb.y, LEVEL_REF);
      rows.pairs++;
      if (vRef === relation(da.y, db.y, LEVEL_DRAWN)) rows.agree++;
      if (vRef === 0) {
        order.pairs++;
        if (relation(ra.x, rb.x, LEVEL_REF) === relation(da.x, db.x, LEVEL_DRAWN)) order.agree++;
      }
    }
  }

  const overlaps: [string, string][] = [];
  const boxes = [...drawn.entries()];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const [a, b] = [boxes[i][1], boxes[j][1]];
      // A pixel of slack: boxes drawn edge to edge don't overlap.
      if (a.x + a.w > b.x + 1 && b.x + b.w > a.x + 1 && a.y + a.h > b.y + 1 && b.y + b.h > a.y + 1) {
        overlaps.push([boxes[i][0], boxes[j][0]]);
      }
    }
  }

  return {
    nodes: names.length,
    matched: matched.length,
    unmatched: names.filter((n) => !reference.has(n)),
    rows,
    order,
    overlaps,
  };
}

/** A fraction as a share, 1 when there was nothing to compare. */
export const share = ({ agree, pairs }: { agree: number; pairs: number }) => (pairs === 0 ? 1 : agree / pairs);

/** A node's shape and drawn size: its shape kind (NodeShape) and its box. */
export interface ShapedBox {
  shape: string;
  w: number;
  h: number;
}

/** A node whose shape isn't show_graph's: what show_graph draws, and what the canvas does. */
export interface ShapeMismatch {
  node: string;
  /** show_graph's Graphviz shape, the canvas kind that stands for it, and width over height. */
  expected: { shape: string; kind: string | null; aspect: number };
  actual: { shape: string; aspect: number };
}

/** How far a node's proportions may stray from show_graph's (#385). */
export const ASPECT_TOLERANCE = 0.05;

/**
 * Does each node have show_graph's shape (#385)? For every canvas node show_graph
 * also draws, its shape kind must be the kind show_graph's Graphviz `shape`
 * names (`kindOf` maps one to the other), and its width-to-height ratio
 * within ASPECT_TOLERANCE of show_graph's. Sizes differ (PsyNeuView's text
 * is bigger), proportions shouldn't. `reference` sizes are show_graph's, in
 * any unit; `drawn` sizes are the canvas's.
 */
export function measureShapes(
  drawn: Map<string, ShapedBox>,
  reference: Map<string, { shape?: string; w: number; h: number }>,
  kindOf: (graphvizShape: string) => string | null,
): { agree: number; nodes: number; off: string[]; mismatches: ShapeMismatch[] } {
  let agree = 0;
  let nodes = 0;
  const off: string[] = [];
  const mismatches: ShapeMismatch[] = [];
  for (const [name, d] of drawn) {
    const r = reference.get(name);
    if (!r || !r.shape || !(r.h > 0) || !(d.h > 0)) continue;
    nodes++;
    const want = kindOf(r.shape);
    const ratio = d.w / d.h / (r.w / r.h);
    const problems: string[] = [];
    if (want !== d.shape) problems.push(`${d.shape}, show_graph ${r.shape}`);
    if (Math.abs(ratio - 1) > ASPECT_TOLERANCE) {
      problems.push(`aspect ${(d.w / d.h).toFixed(2)}, show_graph ${(r.w / r.h).toFixed(2)}`);
    }
    if (problems.length) {
      off.push(`${name}: ${problems.join("; ")}`);
      mismatches.push({
        node: name,
        expected: { shape: r.shape, kind: want, aspect: r.w / r.h },
        actual: { shape: d.shape, aspect: d.w / d.h },
      });
    } else agree++;
  }
  return { agree, nodes, off, mismatches };
}

/** A node's self-loop as drawn: the node's box, and points along the loop, in any one unit. */
export interface DrawnLoop {
  box: Box;
  points: Center[];
}

/** Where a self-loop sits on its node, and how far it reaches out from the node's oval, as a share of the node's half-width. */
export interface LoopLook {
  side: string;
  reach: number;
}

const LOOP_SIDES = ["right", "below right", "below", "below left", "left", "above left", "above", "above right"];

/** The side and reach of a self-loop: its farthest point from the node's outline. */
export function loopLook({ box, points }: DrawnLoop): LoopLook {
  const a = box.w / 2, b = box.h / 2;
  let reach = 0, at = { x: 1, y: 0 };
  for (const p of points) {
    const d = { x: p.x - box.x - a, y: p.y - box.y - b };
    const onOval = Math.hypot(d.x / a, d.y / b); // 1 on the outline
    const out = onOval > 0 ? Math.hypot(d.x, d.y) * (1 - 1 / onOval) : 0;
    if (out > reach) {
      reach = out;
      at = d;
    }
  }
  const eighth = Math.round(Math.atan2(at.y / b, at.x / a) / (Math.PI / 4));
  return { side: LOOP_SIDES[(eighth + 8) % 8], reach: reach / Math.min(a, b) };
}

/**
 * How much larger or smaller than show_graph's a loop may be, as a ratio of
 * their reaches: PsyNeuView's nodes are enlarged by a little more or less
 * than the picture, and a loop may be drawn a step smaller to fit.
 */
export const LOOP_SIZE_TOLERANCE = 1.4;

/**
 * Is each self-loop on show_graph's side of its node, and about its size
 * (#771)? `drawn` is the canvas's loops and `reference` show_graph's, by node.
 * Loops on only one of the two pictures aren't counted here.
 */
export function measureSelfLoops(
  drawn: Map<string, DrawnLoop>,
  reference: Map<string, DrawnLoop>,
): { loops: number; side: number; size: number; offSide: string[]; offSize: string[] } {
  const out = { loops: 0, side: 0, size: 0, offSide: [] as string[], offSize: [] as string[] };
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  for (const [node, d] of drawn) {
    const r = reference.get(node);
    if (!r) continue;
    out.loops++;
    const [mine, theirs] = [loopLook(d), loopLook(r)];
    if (mine.side === theirs.side) out.side++;
    else out.offSide.push(`${node}: ${mine.side}, show_graph ${theirs.side}`);
    const ratio = mine.reach / theirs.reach;
    if (ratio <= LOOP_SIZE_TOLERANCE && ratio >= 1 / LOOP_SIZE_TOLERANCE) out.size++;
    else out.offSize.push(`${node}: reaches ${pct(mine.reach)} of the radius, show_graph ${pct(theirs.reach)}`);
  }
  return out;
}
