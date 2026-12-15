/**
 * The diary's note box (#616): type a note, press Add note (or ⌘Return).
 *
 * **The dictation slot, for voice (#617).** `renderDictate` draws a control
 * beside Add note — #617's press-to-talk microphone button, put in by
 * diaryDictation.tsx — and is handed the box (`DictationTarget`), whose text
 * it replaces with `setDictated(value, { engine })`;
 * `insert(text, { engine })` puts a transcript in at the cursor. Either
 * way the text stays editable, and a note that holds dictated text is
 * recorded with `source: "spoken"` and the engine named (owner decision 3a
 * on #617); otherwise `source: "typed"`. Without `renderDictate` the box is
 * typing only; nothing here listens to a microphone.
 */

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useDiaryStore } from "@/stores/diaryStore";
import { Button } from "./Button";

/** What a dictation control gets from the note box (#617). */
export interface DictationTarget {
  /** The box's text now. */
  value: string;
  /** Replace the box's text with dictated text (marks the note spoken). */
  setDictated: (value: string, origin?: { engine?: string }) => void;
  /** The text box, for a control that focuses it or takes a shortcut from it. */
  targetRef: RefObject<HTMLTextAreaElement | null>;
  /** Put text in the box at the cursor; `engine` names the speech engine. */
  insert: (text: string, origin?: { engine?: string }) => void;
  /** False while the box can't take a note (the diary is paused). */
  enabled: boolean;
}

export interface DiaryNoteBoxProps {
  /** Records the note; throws to keep the text in the box. */
  onAdd: (text: string, origin: { spoken?: boolean; engine?: string }) => Promise<void>;
  /** Why the box can't take a note now (paused), or null. */
  disabledReason?: string | null;
  /** #617's press-to-talk button goes here. */
  renderDictate?: (target: DictationTarget) => ReactNode;
}

export function DiaryNoteBox({ onAdd, disabledReason = null, renderDictate }: DiaryNoteBoxProps) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The engine of any dictated text in the box, so the note says it was spoken.
  const spokenEngine = useRef<string | null>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const enabled = !disabledReason;

  // A restart would lose it, so a restart asks for it first.
  const unsent = !!text.trim();
  useEffect(() => {
    useDiaryStore.setState({ noteUnsent: unsent });
    return () => useDiaryStore.setState({ noteUnsent: false });
  }, [unsent]);

  const insert: DictationTarget["insert"] = (words, origin) => {
    const el = boxRef.current;
    const at = el ? el.selectionStart : text.length;
    const end = el ? el.selectionEnd : text.length;
    const before = text.slice(0, at);
    const gap = before && !/\s$/.test(before) ? " " : "";
    setText(before + gap + words + text.slice(end));
    spokenEngine.current = origin?.engine ?? spokenEngine.current ?? "";
    el?.focus();
  };

  const setDictated: DictationTarget["setDictated"] = (value, origin) => {
    // Nothing heard yet: typed text stays typed.
    if (value === text) return;
    setText(value);
    spokenEngine.current = origin?.engine ?? spokenEngine.current ?? "";
  };

  const add = async () => {
    const trimmed = text.trim();
    if (!trimmed || !enabled || busy) return;
    setBusy(true);
    setError(null);
    try {
      const engine = spokenEngine.current;
      await onAdd(trimmed, engine !== null ? { spoken: true, ...(engine ? { engine } : {}) } : {});
      setText("");
      spokenEngine.current = null;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      data-testid="diary-note-box"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
      style={{ display: "flex", flexDirection: "column", gap: 6 }}
    >
      <label htmlFor="diary-note-text" style={{ fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-muted)" }}>
        Add a note
      </label>
      <textarea
        id="diary-note-text"
        ref={boxRef}
        data-testid="diary-note-text"
        value={text}
        disabled={!enabled}
        maxLength={10_000}
        rows={3}
        placeholder={enabled ? "What you tried, what you expected, what you saw…" : (disabledReason ?? "")}
        onChange={(e) => {
          setText(e.target.value);
          if (!e.target.value) spokenEngine.current = null;
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void add();
          }
        }}
        style={{
          fontSize: "var(--pnv-fs-13)",
          fontFamily: "inherit",
          padding: "6px 8px",
          minHeight: 56,
          resize: "vertical",
          boxSizing: "border-box",
          width: "100%",
        }}
      />
      {error && (
        <span role="alert" data-testid="diary-note-error" style={{ color: "var(--pnv-danger)", fontSize: "var(--pnv-fs-12)" }}>
          {error}
        </span>
      )}
      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 8 }}>
        {renderDictate?.({ value: text, setDictated, targetRef: boxRef, insert, enabled })}
        <Button
          kind="primary"
          type="submit"
          disabled={!enabled || busy || !text.trim()}
          data-testid="diary-note-add"
          data-tip={!enabled ? (disabledReason ?? undefined) : text.trim() ? "Add this note to the diary (⌘Return)" : "Type a note first"}
        >
          Add note
        </Button>
      </div>
    </form>
  );
}
