/**
 * A projection from a node to itself, drawn as a loop on the node (#425), as
 * show_graph draws a RecurrentTransferMechanism's or an LCA's recurrent
 * projection.
 *
 * The loop leaves the node's outline at one point and comes back at another
 * (two distinct attachment points, design principle 3: no two arrows meet at
 * one point), on the side of the node the fewest other arrows use: the right,
 * as Graphviz puts it, unless the node's other arrows come and go there.
 *
 * #597: the loop travels **downward** by default: it leaves the node at the
 * higher of its two points and comes back at the lower, so its arrowhead
 * points down. *Settings ▸ Appearance ▸ Lines between nodes ▸ Self-loop
 * direction* turns it upward. Only the direction is ours: where the loop sits
 * follows show_graph, in every layout. A loop on the top or bottom of its
 * node has its two ends level, and keeps its way round.
 *
 * #771: the loop is show_graph's size too. Graphviz draws every self-loop the
 * same size whatever the node's: it reaches 18 points out from the outline
 * and is usually about 46 points tall (measured on every self-loop of the
 * bundled reference models). Like show_graph enlarges show_graph's picture
 * about 1.2 times on those models, so a loop here reaches LOOP_REACH out and
 * opens LOOP_HALF_OPENING either side of its middle, on every node.
 */
import type { Oval } from "./edgeLanes";
import { bestRoute, flawless, lengthOf } from "./routeScore";

/** Which way a loop travels round: down (leave high, come back low) or up. */
export type LoopDirection = "down" | "up";
export const DEFAULT_LOOP_DIRECTION: LoopDirection = "down";

interface Point {
  x: number;
  y: number;
}

/** The sides a loop can take, in order of preference: right (Graphviz's), left, below, above. */
const SIDES = [0, Math.PI, Math.PI / 2, -Math.PI / 2];

/** How far a loop reaches out from its node's outline: show_graph's 18 points, enlarged 1.2 times (#771). */
export const LOOP_REACH = 22;
/** How far each of a loop's two ends is from the middle of its side: half of show_graph's 46 points, enlarged 1.2 times. */
export const LOOP_HALF_OPENING = 28;
/** On a small node the ends open no wider than this share of its half-width (show_graph's TASK in the horse race). */
const MAX_OPENING_SHARE = 0.68;
/** How much the loop narrows as it leaves the node, so it comes back aslant, its arrowhead pointing along it, as show_graph's does. */
const LOOP_TAPER = 0.5;
/** The arrowhead a loop is sized for, in units long: the default one. */
const LOOP_HEAD_LENGTH = 20;

/**
 * How far out the loops reach for an arrowhead `headLength` units long (it
 * follows the line width and the Style tab): a longer one would otherwise
 * cover the loop it ends. Only the reach grows; the opening stays, so the
 * loop still fits between the node's other lines.
 */
export const loopReachFor = (headLength: number) => LOOP_REACH * Math.max(1, headLength / LOOP_HEAD_LENGTH);

const angleGap = (a: number, b: number) => {
  let d = Math.abs(a - b) % (2 * Math.PI);
  if (d > Math.PI) d = 2 * Math.PI - d;
  return d;
};

/** How far the nearest other arrow must be from a side's direction for the loop to take it. */
export const LOOP_CLEARANCE_RAD = (48 * Math.PI) / 180;

/**
 * The direction (radians, screen coordinates: 0 is right, π/2 is down) of the
 * side the loop goes on: the first side, in order of preference, that the
 * node's other arrows keep clear of (LOOP_CLEARANCE_RAD), so the loop sits on
 * the right, where show_graph draws it, unless an arrow leaves there; failing
 * that, the side furthest from every other arrow. `others` are the centres of
 * the nodes at the far ends of the node's other arrows. A first guess only,
 * for before any line has been drawn: `placeSelfLoop` knows the lines' courses.
 */
export function selfLoopSide(oval: Oval, others: Point[]): number {
  const aims = others
    .filter((p) => Math.hypot(p.x - oval.cx, p.y - oval.cy) > 1e-6)
    .map((p) => Math.atan2(p.y - oval.cy, p.x - oval.cx));
  if (!aims.length) return SIDES[0];
  const gapAt = (side: number) => Math.min(...aims.map((a) => angleGap(a, side)));
  const clear = SIDES.find((side) => gapAt(side) >= LOOP_CLEARANCE_RAD);
  if (clear !== undefined) return clear;
  let best = SIDES[0];
  for (const side of SIDES) if (gapAt(side) > gapAt(best) + 1e-3) best = side;
  return best;
}

export interface SelfLoop {
  /** Where the loop leaves the node and where it comes back: two different points. */
  start: Point;
  end: Point;
  /** The SVG path, from start to end. */
  path: string;
  /** The loop's farthest point from the node, where its label sits. */
  apex: Point;
}

/**
 * The loop on `oval`'s `side`. `onOutline` moves a point on the oval onto the
 * node's drawn outline (an octagon's, say), along the same ray. `size` scales
 * the whole loop, its `reach` and its opening.
 */
export function selfLoopGeometry(
  oval: Oval,
  side: number,
  onOutline: (p: Point) => Point = (p) => p,
  size = 1,
  direction: LoopDirection = DEFAULT_LOOP_DIRECTION,
  reach = LOOP_REACH,
): SelfLoop {
  const a = oval.a || 1, b = oval.b || 1;
  // Out from the node, and across it.
  const u = { x: Math.cos(side), y: Math.sin(side) };
  const n = { x: -u.y, y: u.x };
  const open = Math.min(size * LOOP_HALF_OPENING, MAX_OPENING_SHARE * Math.hypot(a * n.x, b * n.y));
  // The oval's far point `across` from the middle of the side: where the line
  // through there, running out along the side, crosses it.
  const A = (u.x / a) ** 2 + (u.y / b) ** 2;
  const rim = (across: number): Point => {
    const B = across * ((u.x * n.x) / a ** 2 + (u.y * n.y) / b ** 2);
    const C = across ** 2 * ((n.x / a) ** 2 + (n.y / b) ** 2) - 1;
    const t = (-B + Math.sqrt(Math.max(0, B * B - A * C))) / A;
    return onOutline({ x: oval.cx + n.x * across + u.x * t, y: oval.cy + n.y * across + u.y * t });
  };
  let start = rim(-open);
  let end = rim(open);
  // #597: travel the chosen way round: downward leaves at the higher point.
  // Screen y grows downward. Ends level (a loop above or below) keep their order.
  if ((direction === "down" && start.y > end.y + 0.5) || (direction === "up" && start.y < end.y - 0.5)) {
    [start, end] = [end, start];
  }
  // Its far point is the reach out from the outline at the middle of the side.
  // A cubic's midpoint is (P0 + 3 P1 + 3 P2 + P3) / 8, so the control points
  // go a third further out from the ends than the loop does.
  const out = (p: Point) => (p.x - oval.cx) * u.x + (p.y - oval.cy) * u.y;
  const base = (out(start) + out(end)) / 2;
  const pull = (out(rim(0)) + size * reach - base) * (4 / 3);
  const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  const control = (p: Point): Point => ({
    x: mid.x + (p.x - mid.x) * LOOP_TAPER + u.x * pull,
    y: mid.y + (p.y - mid.y) * LOOP_TAPER + u.y * pull,
  });
  const c1 = control(start), c2 = control(end);
  const path = `M ${start.x} ${start.y} C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${end.x} ${end.y}`;
  const apex = {
    x: (start.x + 3 * c1.x + 3 * c2.x + end.x) / 8,
    y: (start.y + 3 * c1.y + 3 * c2.y + end.y) / 8,
  };
  return { start, end, path, apex };
}

/** A node's box, in the same coordinates as the loop: a loop must not enter one. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The points along an SVG path as the app draws its lines (M, L, Q and C,
 * absolute), about `step` units apart, for measuring what a loop would touch.
 */
export function pathPoints(d: string, step = 4): Point[] {
  const tokens = d.match(/[MLQCZ]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? [];
  const out: Point[] = [];
  let cur: Point | null = null;
  let start: Point | null = null;
  let cmd = "";
  let i = 0;
  const num = () => Number(tokens[i++]);
  const curve = (ctrl: Point[], end: Point) => {
    const from = cur as Point;
    const all = [from, ...ctrl, end];
    let len = 0;
    for (let k = 1; k < all.length; k++) len += Math.hypot(all[k].x - all[k - 1].x, all[k].y - all[k - 1].y);
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = 1; k <= n; k++) {
      const t = k / n, u = 1 - t;
      if (ctrl.length === 2) {
        const [c1, c2] = ctrl;
        out.push({
          x: u * u * u * from.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * end.x,
          y: u * u * u * from.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * end.y,
        });
      } else if (ctrl.length === 1) {
        const [c] = ctrl;
        out.push({ x: u * u * from.x + 2 * u * t * c.x + t * t * end.x, y: u * u * from.y + 2 * u * t * c.y + t * t * end.y });
      } else {
        out.push({ x: from.x + (end.x - from.x) * t, y: from.y + (end.y - from.y) * t });
      }
    }
    cur = end;
  };
  while (i < tokens.length) {
    if (/^[MLQCZ]$/i.test(tokens[i])) cmd = tokens[i++].toUpperCase();
    if (cmd === "Z") {
      if (cur && start) curve([], start);
      continue;
    }
    if (i >= tokens.length || Number.isNaN(Number(tokens[i]))) break;
    if (cmd === "M") {
      cur = start = { x: num(), y: num() };
      out.push(cur);
      cmd = "L"; // further pairs after an M are lines
    } else if (!cur) {
      break;
    } else if (cmd === "L") {
      curve([], { x: num(), y: num() });
    } else if (cmd === "Q") {
      const c = { x: num(), y: num() };
      curve([c], { x: num(), y: num() });
    } else if (cmd === "C") {
      const c1 = { x: num(), y: num() }, c2 = { x: num(), y: num() };
      curve([c1, c2], { x: num(), y: num() });
    } else {
      break;
    }
  }
  return out;
}

/** How near another line may come to a loop: a little more than the 5 units at which two strokes read as one (#389). */
export const LOOP_LINE_CLEARANCE = 8;

/** The sides tried, in order of preference: the four of `SIDES`, then the four corners between them. */
const ALL_SIDES = [...SIDES, Math.PI / 4, (3 * Math.PI) / 4, -Math.PI / 4, (-3 * Math.PI) / 4];
/** The loop sizes tried on each side before the next side (#771): the usual, then smaller, about show_graph's own size unenlarged. */
const SIZES = [1, 0.8];
/** Tried last, on every side: a larger loop, for where every other one touches something. */
const LARGE = 1.3;

const segDist = (p: Point, a: Point, b: Point) => {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};

/** What a candidate loop touches: the length along it within the clearance of another line, and the length inside another node. */
export function loopContact(loop: Point[], lines: Point[][], boxes: Box[] = [], clearance = LOOP_LINE_CLEARANCE) {
  let onLines = 0, inNodes = 0;
  for (let k = 1; k < loop.length; k++) {
    // Each piece by its middle, so a loop scores the same whichever way it
    // travels (#597: the direction setting never moves a loop).
    const p = { x: (loop[k].x + loop[k - 1].x) / 2, y: (loop[k].y + loop[k - 1].y) / 2 };
    const len = Math.hypot(loop[k].x - loop[k - 1].x, loop[k].y - loop[k - 1].y);
    let near = false;
    for (const line of lines) {
      for (let j = 1; j < line.length && !near; j++) if (segDist(p, line[j - 1], line[j]) < clearance) near = true;
      if (near) break;
    }
    if (near) onLines += len;
    if (boxes.some((b) => p.x > b.x && p.x < b.x + b.w && p.y > b.y && p.y < b.y + b.h)) inNodes += len;
  }
  return { onLines, inNodes };
}

/**
 * The loop on `oval`, placed clear of `lines`, the other lines as drawn (as
 * points, see `pathPoints`), and of `boxes`, the other nodes (#464). Each
 * side is tried in order of preference (show_graph's right first), at the
 * usual size and then smaller, before the next side: a smaller loop where
 * show_graph draws it is nearer its picture than a full-size one elsewhere
 * (#771). A larger one is tried only after every side. The candidates are
 * compared by the routing order (#597, utils/routeScore.ts): first what it
 * hides (length inside another node), then what it overlaps (length within
 * the clearance of another line), then its length. The first loop that
 * touches nothing is taken; if every one touches something, the best by
 * that order, the earlier on a tie.
 *
 * Before #597 a node counted 100 times a line, so a loop could sit a little
 * inside a node to keep off a long run of line; now nothing hidden always wins.
 *
 * `reach` is how far the usual size reaches out (see `loopReachFor`).
 */
export function placeSelfLoop(
  oval: Oval,
  lines: Point[][],
  onOutline: (p: Point) => Point = (p) => p,
  boxes: Box[] = [],
  direction: LoopDirection = DEFAULT_LOOP_DIRECTION,
  reach = LOOP_REACH,
): SelfLoop & { side: number; size: number } {
  // Only what lies near the node can touch a loop on it.
  const far = Math.max(oval.a, oval.b) * Math.SQRT2 + LARGE * reach + LOOP_LINE_CLEARANCE;
  const nearBy = (p: Point) => Math.abs(p.x - oval.cx) < far && Math.abs(p.y - oval.cy) < far;
  const near = lines.filter((l) => l.some(nearBy));
  const nearBoxes = boxes.filter(
    (b) => b.x < oval.cx + far && b.x + b.w > oval.cx - far && b.y < oval.cy + far && b.y + b.h > oval.cy - far,
  );
  function* candidates() {
    const at = (side: number, size: number) => ({ ...selfLoopGeometry(oval, side, onOutline, size, direction, reach), side, size });
    for (const side of ALL_SIDES) for (const size of SIZES) yield at(side, size);
    for (const side of ALL_SIDES) yield at(side, LARGE);
  }
  const got = bestRoute(
    candidates(),
    (loop) => {
      const pts = pathPoints(loop.path, 3);
      const { onLines, inNodes } = loopContact(pts, near, nearBoxes);
      // A loop is one curve: no control points between its ends.
      return { hidden: inNodes, overlap: onLines, length: lengthOf(pts), controlPoints: 0 };
    },
    flawless,
  );
  return got!.best;
}
