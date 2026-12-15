/**
 * The badges beside the toolbar's model title, as compact chips (#522).
 *
 * Shown only with Settings ▸ Appearance ▸ Toolbar ▸ Show tags beside the
 * model name on (#599). By default the only things beside the title are the
 * attention marks (`mark`, below): words, for what needs the person.
 *
 * They stand in a column of two rows beside the title, one badge to a row,
 * each centred on the line of the title beside it (the model's name, then
 * the file name); a third or fourth badge starts a second column. Each badge
 * says what it is in words ("PsyNeuLink from GitHub · read only", "Python
 * script · not standard format").
 *
 * The model's name wins the space: when the title would otherwise be
 * shortened, the badges switch to their compact words ("GitHub · read only",
 * "Python script") first, and only then does the title shorten. The full
 * words stay in the element (the dropped part visually hidden), in the hover
 * text and in the accessible name. The chip around them (FilePathChip in
 * Toolbar.tsx) decides; each badge asks `useBadgesCompact()` and passes its
 * props through `chip`.
 */

import { createContext, createElement, useContext, type CSSProperties, type ReactNode } from "react";

export const BadgeCompactContext = createContext(false);

/** True while the badges beside the model title use their compact words. */
export function useBadgesCompact(): boolean {
  return useContext(BadgeCompactContext);
}

/** A chip's height: the title's second line, so the two rows line up with its two lines. */
export const CHIP_HEIGHT = 12;
/** The title's first line (the model's name, 12 px text). */
export const TITLE_LINE_HEIGHT = 14;
/**
 * The whole title-and-badges block: its two lines, 26 px. Fixed, with
 * explicit line heights, so no font's metrics can make it taller than the
 * toolbar's row of 12 px-text buttons (26 px with Linux fonts, 27 on macOS):
 * the toolbar keeps its height with a model open (#522; 15 px here made it
 * 1 px taller on CI's Linux fonts).
 */
export const TITLE_BLOCK_HEIGHT = TITLE_LINE_HEIGHT + CHIP_HEIGHT;
/** The rows the badges stand in: the title's two lines (ModelTitle.tsx). */
export const BADGE_ROWS = `${TITLE_LINE_HEIGHT}px ${CHIP_HEIGHT}px`;

const VISUALLY_HIDDEN: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
};

/** The full words, with all but `short` visually hidden (`short` is their start or end). */
function words(text: string, short: string | undefined, compact: boolean): ReactNode {
  if (!compact || !short || short === text) return text;
  const hidden = (s: string) => createElement("span", { key: "h", style: VISUALLY_HIDDEN }, s);
  if (text.endsWith(short)) return [hidden(text.slice(0, text.length - short.length)), short];
  if (text.startsWith(short)) return [short, hidden(text.slice(short.length))];
  return [short, hidden(` (${text})`)];
}

/**
 * A badge's props as a chip: `style` is the badge's own colours (its
 * `border` becomes an inset outline, so the chip is exactly CHIP_HEIGHT
 * tall); `short` is its compact words, a start or end of `text`.
 */
export function chip(
  compact: boolean,
  text: string,
  short: string | undefined,
  style: CSSProperties,
  title?: string,
): { children: ReactNode; style: CSSProperties; "data-tip"?: string; "aria-label": string; "data-compact"?: "true" } {
  const edge = String(style.border ?? "").replace(/^1px solid\s+/, "");
  const shortened = compact && !!short && short !== text;
  return {
    children: words(text, short, compact),
    style: {
      ...style,
      position: "relative",
      display: "inline-flex",
      alignItems: "center",
      boxSizing: "border-box",
      height: CHIP_HEIGHT,
      lineHeight: `${CHIP_HEIGHT}px`,
      margin: 0,
      padding: "0 4px",
      border: "none",
      boxShadow: edge ? `inset 0 0 0 1px ${edge}` : undefined,
      borderRadius: 3,
      fontSize: "var(--pnv-fs-10)",
      fontFamily: "inherit",
      whiteSpace: "nowrap",
      flexShrink: 0,
    },
    // #662: the app's own tooltip, not the browser's.
    "data-tip": shortened && title ? `${text}: ${title}` : title,
    "aria-label": text,
    ...(shortened ? { "data-compact": "true" as const } : {}),
  };
}

/**
 * An attention mark beside the title (#599): autosave that isn't saving, or
 * editing your own PsyNeuLink checkout. Colored words, not a tag, as tall as
 * a press needs (24 px) inside the title's 26. A press opens the model card,
 * which says what it is about and has the action. `short` is for when the
 * title needs the room, as for a badge.
 */
export const MARK_HEIGHT = 24;

export function mark(
  compact: boolean,
  text: string,
  short: string | undefined,
  color: string,
  title: string,
): { children: ReactNode; style: CSSProperties; "data-tip": string; "aria-label": string; "data-compact"?: "true" } {
  const c = chip(compact, text, short, { color, background: "none", cursor: "pointer" }, title);
  return {
    ...c,
    "data-tip": c["data-tip"] ?? title,
    "aria-label": `${text}: model details`,
    style: { ...c.style, height: MARK_HEIGHT, lineHeight: `${MARK_HEIGHT}px`, fontWeight: 600 },
  };
}
