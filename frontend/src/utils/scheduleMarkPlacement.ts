/**
 * Where the clock on a node with a condition goes (#770), so it covers nothing
 * and nothing covers it: the node, other nodes, lines, arrowheads, self-loops,
 * line names, badges and ports (nothing hidden on the graph, #389).
 *
 * It starts just outside the outline, up and to the right, and turns round the
 * node to the nearest free place; with none there, it looks a little further
 * out. The result depends only on the picture, so the same layout always puts
 * the marks in the same places. A node with no free place near it gets none,
 * rather than one that hides something; its Inspector section still says it.
 *
 * All lengths are flow units.
 */
import type { Box, P } from "./lineNamePlacement";

/** The mark's diameter. */
export const MARK_SIZE = 16;
/** The room left round it. */
export const MARK_GAP = 2;
/** How far out it may go, and in what steps. */
const FAR = 40;
const STEP = 6;
const TURN = Math.PI / 12;
const START = -Math.PI / 4;

/** A node to mark: `square` when its outline is its box (a frame, a rectangle). */
export interface NodeToMark { id: string; box: Box; square: boolean }
/** What is drawn: solid ovals or boxes, and lines with the half-width each takes up. */
export interface Drawn {
  solids: { box: Box; oval: boolean }[];
  lines: { pts: P[]; half: number }[];
}

const R = MARK_SIZE / 2 + MARK_GAP;

/** The point on the outline at an angle from the middle, and the way out from it. */
function outline(b: Box, square: boolean, angle: number): { x: number; y: number; nx: number; ny: number } {
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, a = (b.x1 - b.x0) / 2, c = (b.y1 - b.y0) / 2;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  if (square) {
    // By proportion, so -45° is the corner whatever the box's shape.
    const k = 1 / Math.max(Math.abs(cos), Math.abs(sin));
    const ux = cos * k, uy = sin * k;
    const nx = Math.abs(ux) > 0.999 ? Math.sign(ux) : 0, ny = Math.abs(uy) > 0.999 ? Math.sign(uy) : 0;
    const L = Math.hypot(nx, ny) || 1;
    return { x: cx + a * ux, y: cy + c * uy, nx: nx / L, ny: ny / L };
  }
  const nx = cos / a, ny = sin / c, L = Math.hypot(nx, ny) || 1;
  return { x: cx + a * cos, y: cy + c * sin, nx: nx / L, ny: ny / L };
}

/** Whether a circle of radius `r` about `p` meets the solid: sampled for an oval, exact for a box. */
export function meetsSolid(p: P, r: number, b: Box, oval: boolean): boolean {
  const dx = Math.max(b.x0 - p.x, 0, p.x - b.x1), dy = Math.max(b.y0 - p.y, 0, p.y - b.y1);
  if (Math.hypot(dx, dy) >= r) return false;
  if (!oval) return true;
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, a = (b.x1 - b.x0) / 2, c = (b.y1 - b.y0) / 2;
  if (((p.x - cx) / a) ** 2 + ((p.y - cy) / c) ** 2 <= 1) return true;
  for (let i = 0; i < 72; i++) {
    const t = (i * Math.PI) / 36;
    if (Math.hypot(cx + a * Math.cos(t) - p.x, cy + c * Math.sin(t) - p.y) < r) return true;
  }
  return false;
}

/** The distance from `p` to a line given by its points. */
export function toLine(p: P, pts: P[]): number {
  let best = pts.length === 1 ? Math.hypot(p.x - pts[0].x, p.y - pts[0].y) : Infinity;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return best;
}

/** Each mark's middle, from its node's top left corner. */
export function placeScheduleMarks(nodes: NodeToMark[], drawn: Drawn): Record<string, P> {
  const lines = drawn.lines.filter((l) => l.pts.length).map((l) => ({
    ...l,
    x0: Math.min(...l.pts.map((p) => p.x)), x1: Math.max(...l.pts.map((p) => p.x)),
    y0: Math.min(...l.pts.map((p) => p.y)), y1: Math.max(...l.pts.map((p) => p.y)),
  }));
  const placed: P[] = [];
  const free = (p: P) =>
    !placed.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < MARK_SIZE + MARK_GAP) &&
    !drawn.solids.some((s) => meetsSolid(p, R, s.box, s.oval)) &&
    !lines.some((l) => {
      const r = R + l.half;
      return p.x > l.x0 - r && p.x < l.x1 + r && p.y > l.y0 - r && p.y < l.y1 + r && toLine(p, l.pts) < r;
    });
  const out: Record<string, P> = {};
  for (const { id, box, square } of [...nodes].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    search: for (let far = 0; far <= FAR; far += STEP) {
      for (let i = 0; i < 24; i++) {
        // Nearest the start first: 0, +15°, -15°, +30°…
        const angle = START + TURN * (i % 2 ? (i + 1) / 2 : -i / 2);
        const o = outline(box, square, angle);
        const d = R + 0.5 + far;
        const p = { x: o.x + o.nx * d, y: o.y + o.ny * d };
        if (!free(p)) continue;
        out[id] = { x: p.x - box.x0, y: p.y - box.y0 };
        placed.push(p);
        break search;
      }
    }
  }
  return out;
}
