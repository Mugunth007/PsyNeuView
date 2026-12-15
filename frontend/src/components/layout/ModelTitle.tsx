/**
 * The toolbar's model title: which model is open, as the menus name it (#422).
 *
 * Two lines within the toolbar's height: the menu title on top, and below it
 * one quiet line of small gray words (#599): the file name (for the user's own
 * file, its folder), where it comes from, and "read only" when it is, whatever
 * the reason. With Settings ▸ Appearance ▸ Toolbar ▸ Show tags beside the
 * model name on, the second line is the file name and the source tag, and the
 * tags beside the title say the rest. From the identity the server gives every
 * open (stores/modelIdentityStore.ts). What is dropped when space runs out
 * follows one written rule (utils/modelTitle.ts, and
 * docs/file-conventions.md). Clicking it opens the model card (ModelCard.tsx).
 * The window or tab title is the label.
 */

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import { useModelAccess } from "@/hooks/useModelAccess";
import { useModelIdentity, useModelIdentityStore } from "@/stores/modelIdentityStore";
import { useModelTagsStore } from "@/stores/modelTagsStore";
import {
  QUIET_SEPARATOR,
  READ_ONLY_WORDS,
  SOURCE_TAG,
  fitQuietLine,
  fitTitle,
  quietLine,
  titleParts,
  windowTitle,
  type ModelIdentity,
  type QuietLine,
  type TitleParts,
} from "@/utils/modelTitle";
import { CHIP_HEIGHT, TITLE_BLOCK_HEIGHT, TITLE_LINE_HEIGHT } from "./badgeChip";
import { ModelCard } from "./ModelCard";

const GAP = 6;

const STYLE: Record<keyof TitleParts, CSSProperties> = {
  label: { fontSize: "var(--pnv-fs-12)", fontWeight: 600, color: "var(--pnv-text)" },
  file: { fontSize: "var(--pnv-fs-11)", fontFamily: "var(--pnv-font-mono)", color: "var(--pnv-text-hint)" },
  tag: {
    fontSize: "var(--pnv-fs-10)",
    fontWeight: 600,
    color: "var(--pnv-primary-text-on-tint)",
    background: "var(--pnv-primary-tint)",
    // An inset outline, not a border: the tag's box is then exactly its line's
    // height and sits on the same top as the file name beside it.
    boxShadow: "inset 0 0 0 1px var(--pnv-primary-tint-border)",
    borderRadius: 3,
    padding: "0 5px",
  },
  folder: { fontSize: "var(--pnv-fs-11)", color: "var(--pnv-text-faint)" },
};

/** Line 2 is smaller throughout. */
const SMALL: Partial<Record<keyof TitleParts, CSSProperties>> = {
  label: { fontSize: "var(--pnv-fs-10)", fontWeight: 400, fontFamily: "var(--pnv-font-mono)", color: "var(--pnv-text-hint)" },
  folder: { fontSize: "var(--pnv-fs-10)" },
  tag: { lineHeight: "12px", height: 12, padding: "0 4px" },
};

/** The title's second line: its height is fixed, whatever is in it. */
const SECOND_LINE: CSSProperties = {
  display: "flex", alignItems: "center", lineHeight: `${CHIP_HEIGHT}px`, height: CHIP_HEIGHT, flexShrink: 0,
};

const ONE_LINE: CSSProperties = { whiteSpace: "nowrap", flexShrink: 0 };

/** A width measurer: a hidden span styled like each part. */
function useMeasure(small: boolean) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const measure = (text: string, part: keyof TitleParts) => {
    const el = ref.current;
    if (!el) return text.length * 7;
    Object.assign(el.style, { fontSize: "", fontWeight: "", fontFamily: "", padding: "", border: "", lineHeight: "" });
    Object.assign(el.style, STYLE[part], small ? SMALL[part] : {});
    el.textContent = text;
    const w = el.getBoundingClientRect().width;
    // Left empty, so the page never holds a second, hidden copy of the title.
    el.textContent = "";
    return w;
  };
  const hidden: CSSProperties = { position: "absolute", visibility: "hidden", whiteSpace: "pre", left: -10000, top: 0 };
  const node = (
    <>
      <span ref={ref} aria-hidden="true" style={hidden} />
    </>
  );
  return { measure, node };
}

/** The hover text: the name in full, where the file is, and what a click does. */
export function identityTooltip(id: ModelIdentity, bundleOrigin?: string | null): string {
  return [id.title, bundleOrigin ?? id.path, "Click for details"].filter(Boolean).join("\n");
}

export function ModelTitle({
  filePath,
  bundleOrigin,
  available,
  onNeeds,
  cardOpen,
  setCardOpen,
}: {
  filePath: string;
  bundleOrigin?: string | null;
  /** Pixels the title may take; measured by the toolbar chip around it. */
  available: number;
  /**
   * Told the width the title needs to show in full (#522), so the chip can
   * fold the badges beside it before it shortens the title.
   */
  onNeeds?: (width: number) => void;
  /** The model card, which the attention marks beside the title open too (#599). */
  cardOpen: boolean;
  setCardOpen: (open: boolean) => void;
}) {
  const tags = useModelTagsStore((s) => s.shown);
  const { readOnly } = useModelAccess();
  const identity = useModelIdentity(filePath);
  const ensure = useModelIdentityStore((s) => s.ensure);
  useEffect(() => {
    void ensure(filePath);
  }, [filePath, ensure]);

  // The window or tab title is the label (#422).
  useEffect(() => {
    document.title = windowTitle(identity);
    return () => {
      document.title = "PsyNeuView";
    };
  }, [identity]);

  const wrapRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!cardOpen) return;
    const onDocClick = (e: MouseEvent) => {
      const on = e.target as HTMLElement;
      // A mark's own click closes the card it opened. The walkthrough bar's
      // buttons aren't "elsewhere": a step can open the card and the next one
      // point inside it (#569).
      if (on.closest?.('[data-opens-model-card], [data-testid="tour-bar"]')) return;
      if (wrapRef.current && !wrapRef.current.contains(on)) setCardOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [cardOpen, setCardOpen]);
  // A button in the card that opens something else closes the card.
  const onCardClick = (e: ReactMouseEvent) => {
    if ((e.target as HTMLElement).closest("[data-closes-model-card]")) setCardOpen(false);
  };

  const big = useMeasure(false);
  const small = useMeasure(true);

  const id: ModelIdentity =
    identity ?? { source: "user", title: null, file: filePath.split("/").pop() || filePath, path: filePath };
  // A bundle's own folder, never the hidden one it is unpacked to.
  const parts = titleParts(bundleOrigin ? { ...id, path: bundleOrigin } : id);
  // Until the server has said which model it is, nothing is said about where
  // it comes from: "Your file" used to flash for every catalog model.
  const tag = identity ? parts.tag : "";
  // Line 2 leads with the file name, or for the user's own file its folder.
  const secondKind: "file" | "folder" = parts.file || (bundleOrigin && !tags) ? "file" : "folder";
  const second = parts.file ?? parts.folder ?? "";
  // As it is drawn: the file name and the folder in different fonts.
  const secondStyle = secondKind === "file" ? "label" : "folder";
  const measureSecond = (text: string, part: keyof TitleParts) =>
    small.measure(text, part === "tag" ? "tag" : secondStyle);

  const whole = quietLine(id, readOnly, bundleOrigin);
  const measureQuiet = (text: string, part: "first" | "words") =>
    small.measure(text, part === "first" ? secondStyle : "folder");

  const [fitted, setFitted] = useState<{ label: string; second: string; tag: string | null; quiet: QuietLine } | null>(null);
  useLayoutEffect(() => {
    const room = Math.max(0, available);
    // Each line by the same rule: line 1 is the label alone; line 2 drops
    // the tag before it shortens the file name (or folder).
    const one = fitTitle({ label: parts.label, file: null, tag: "", folder: null }, room, big.measure, GAP);
    const two = fitTitle({ label: second, file: null, tag, folder: null }, room, measureSecond, GAP);
    const quiet = fitQuietLine(whole, room, measureQuiet);
    setFitted({ label: one.label, second: second ? two.label : "", tag: two.tag, quiet });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [available, parts.label, second, tag, whole.first, whole.source, whole.readOnly]);

  // The width of the title in full: its wider line (#522).
  useLayoutEffect(() => {
    if (!onNeeds) return;
    const line1 = big.measure(parts.label, "label");
    const quietWords = [whole.source, whole.readOnly && READ_ONLY_WORDS].filter(Boolean).map((w) => QUIET_SEPARATOR + w).join("");
    const line2 = !tags
      ? measureQuiet(whole.first ?? "", "first") + (quietWords ? measureQuiet(quietWords, "words") : 0)
      : second
        ? measureSecond(second, "label") + (tag ? GAP + measureSecond(tag, "tag") : 0)
        : 0;
    onNeeds(Math.ceil(Math.max(line1, line2)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parts.label, second, tag, tags, whole.first, whole.source, whole.readOnly, onNeeds]);

  const shown = fitted ?? { label: parts.label, second, tag, quiet: whole };
  const firstStyle = secondKind === "file" ? { ...STYLE.label, ...SMALL.label } : { ...STYLE.folder, ...SMALL.folder };
  const quietWords: CSSProperties = { ...ONE_LINE, whiteSpace: "pre", ...STYLE.folder, ...SMALL.folder, color: "var(--pnv-text-hint)" };
  const tooltip = identityTooltip(id, bundleOrigin);

  return (
    <span ref={wrapRef} data-testid={readOnly ? "model-read-only" : undefined} onClick={onCardClick} style={{ position: "relative", display: "flex", minWidth: 0, overflow: "visible" }}>
      {big.node}
      {small.node}
      <button
        type="button"
        data-testid="model-title"
        data-model-source={id.source}
        data-model-file={id.file}
        aria-label={
          `${id.title ? `${id.title}, ${id.file}` : id.file}` +
          `${bundleOrigin ? " (Project bundle)" : identity ? ` (${SOURCE_TAG[id.source]})` : ""}` +
          `${readOnly ? ", read only" : ""}: model details`
        }
        aria-expanded={cardOpen}
        aria-haspopup="dialog"
        onClick={() => setCardOpen(!cardOpen)}
        data-tip={tooltip}
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-start",
          justifyContent: "center",
          minWidth: 0,
          boxSizing: "border-box",
          height: TITLE_BLOCK_HEIGHT,
          lineHeight: `${TITLE_LINE_HEIGHT}px`,
          overflow: "hidden",
          background: "none",
          border: "none",
          padding: 0,
          cursor: "pointer",
          textAlign: "left",
        }}
      >
        <span style={{ display: "flex", alignItems: "center", lineHeight: `${TITLE_LINE_HEIGHT}px`, height: TITLE_LINE_HEIGHT, flexShrink: 0 }}>
          <span data-testid="model-title-label" style={{ ...ONE_LINE, ...STYLE.label }}>{shown.label}</span>
        </span>
        {tags ? (
          (shown.second || shown.tag) && (
            <span style={{ ...SECOND_LINE, gap: GAP }}>
              {shown.second && (
                <span data-testid={`model-title-${secondKind}`} style={{ ...ONE_LINE, ...firstStyle }}>{shown.second}</span>
              )}
              {shown.tag && (
                <span data-testid="model-title-source" style={{ ...ONE_LINE, ...STYLE.tag, ...SMALL.tag }}>{shown.tag}</span>
              )}
            </span>
          )
        ) : (
          <span data-testid="model-title-line" style={SECOND_LINE}>
            {shown.quiet.first && (
              <span data-testid={`model-title-${secondKind}`} style={{ ...ONE_LINE, ...firstStyle }}>{shown.quiet.first}</span>
            )}
            {identity && shown.quiet.source && (
              <span data-testid="model-title-source" style={quietWords}>{QUIET_SEPARATOR + shown.quiet.source}</span>
            )}
            {shown.quiet.readOnly && (
              <span data-testid="model-title-read-only" style={quietWords}>
                {(shown.quiet.first ? QUIET_SEPARATOR : "") + READ_ONLY_WORDS}
              </span>
            )}
          </span>
        )}
      </button>
      {cardOpen && <ModelCard identity={id} bundleOrigin={bundleOrigin} onClose={() => setCardOpen(false)} />}
    </span>
  );
}
