/**
 * Where the notices (toasts) go, so they never cover a node (#533).
 *
 * Notices are drawn over the window and take no room, so they never move the
 * graph. Their place is the top right, over the toolbar, which covers no node
 * as a rule. A long or stacked notice can reach down over the graph, though;
 * then the stack moves to the first corner of the window where it covers no
 * node. If every corner would, it stays at the top right (the graph is not
 * moved for a notice). The open model's name in the toolbar, with its unsaved
 * dot and its attention marks, counts like a node (#599): in a narrow window
 * an error notice used to cover "read only" and the rest.
 */

import { overlaps, type Box } from "./canvasFreeSpace";

export type NoticeCorner = "top-right" | "bottom-right" | "bottom-left" | "top-left";

/** In order of preference. */
export const NOTICE_CORNERS: NoticeCorner[] = ["top-right", "bottom-right", "bottom-left", "top-left"];

/** The gaps from the window's edges. */
export const NOTICE_INSET = { top: 8, side: 16, bottom: 16 };

/** The box a `w` × `h` stack takes in `corner` of a `winW` × `winH` window. */
export function noticeBox(corner: NoticeCorner, w: number, h: number, winW: number, winH: number): Box {
  const right = corner.endsWith("right");
  const top = corner.startsWith("top");
  const x0 = right ? winW - NOTICE_INSET.side - w : NOTICE_INSET.side;
  const y0 = top ? NOTICE_INSET.top : winH - NOTICE_INSET.bottom - h;
  return { x0, y0, x1: x0 + w, y1: y0 + h };
}

/** The first corner where the stack covers none of `nodes` (screen boxes, the model's name among them); top-right if none. */
export function pickNoticeCorner(w: number, h: number, winW: number, winH: number, nodes: Box[]): NoticeCorner {
  if (w <= 0 || h <= 0) return "top-right";
  for (const c of NOTICE_CORNERS) {
    const b = noticeBox(c, w, h, winW, winH);
    if (!nodes.some((n) => overlaps(b, n))) return c;
  }
  return "top-right";
}
