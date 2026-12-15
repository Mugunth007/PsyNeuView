/**
 * The microphone button beside a text box (#617), and its Listening pill.
 *
 * Press-to-talk, never always listening:
 *   - hold it down and speak; letting go stops;
 *   - or click once to start and again to stop;
 *   - from the keyboard: Enter or Space on the button starts and stops, the
 *     shortcut (⇧⌘D, Ctrl+Shift+D) does the same from the box, and Escape
 *     stops.
 * A red "Listening" pill shows while the microphone is open, announced to
 * screen readers. The words land in the box as they are recognised, for the
 * user to edit before anything is sent; no audio is kept.
 *
 * Off (Settings ▸ General ▸ Voice input) or on the hosted PsyNeuView, it
 * renders nothing. On, with no on-device engine here, it is shown greyed
 * with the reason as its tooltip, and pressing it does nothing.
 *
 * `blockedReason` grays it the same way while the box can't take text (a
 * paused diary), and stops a dictation under way.
 *
 * Usage, for any box (the AI assistant's and the diary's note box have it):
 *
 *   <DictateButton value={note} onChange={setNote} targetRef={noteRef} testId="diary-note-dictate" />
 */
import { useEffect, useRef, type RefObject } from "react";

import { useDictation } from "@/hooks/useDictation";
import { registerCommand } from "@/shortcuts/commands";
import { useShortcutKeys } from "@/shortcuts/useAppShortcuts";
import { Button } from "./Button";

/** A press held longer than this is press-and-hold: letting go stops. Shorter is a click. */
export const HOLD_MS = 350;

interface Props {
  value: string;
  onChange: (value: string) => void;
  /** The box this dictates into: the shortcut works while it has focus, and focus returns to it. */
  targetRef?: RefObject<HTMLElement | null>;
  /** More names to write as in code, such as the open model's. */
  extraNames?: readonly string[];
  testId: string;
  /** What is being dictated, for the button's label: "message", "note". */
  what?: string;
  /** Why the box can't take dictation now, or null: grayed, with this as the tooltip. */
  blockedReason?: string | null;
  /** Where the Listening pill and messages go: above the button, or to its left when a box is right above it. */
  statusAt?: "above" | "left";
}

/** The DictateButtons on screen, newest last; the shortcut goes to the one whose box has focus. */
const mounted: { target?: RefObject<HTMLElement | null>; toggle: () => void }[] = [];

function dispatchShortcut(): boolean {
  if (mounted.length === 0) return false;
  const active = document.activeElement;
  const owner =
    mounted.find((m) => m.target?.current && active && (m.target.current === active || m.target.current.contains(active))) ??
    mounted[mounted.length - 1];
  owner.toggle();
  return true;
}

export function DictateButton({ value, onChange, targetRef, extraNames, testId, what = "text", blockedReason = null, statusAt = "above" }: Props) {
  const dictation = useDictation({ value, onChange, extraNames });
  const d = { ...dictation, available: dictation.available && !blockedReason };
  const keys = useShortcutKeys("voice.dictate");
  const pressedAt = useRef<number | null>(null);

  // Blocked while listening (the diary was paused): the microphone closes.
  const { phase, stop } = dictation;
  useEffect(() => {
    if (blockedReason && (phase === "starting" || phase === "listening")) stop();
  }, [blockedReason, phase, stop]);

  // The shortcut reaches this button while it is shown and has an engine.
  // Blocked, it still takes the shortcut and does nothing with it, so the key
  // doesn't go on to a box behind this one's dialog.
  const toggleRef = useRef(d.toggle);
  toggleRef.current = blockedReason ? () => {} : d.toggle;
  const usable = d.shown && dictation.available;
  useEffect(() => {
    if (!usable) return;
    const entry = { target: targetRef, toggle: () => toggleRef.current() };
    mounted.push(entry);
    const unregister = registerCommand("voice.dictate", dispatchShortcut);
    return () => {
      mounted.splice(mounted.indexOf(entry), 1);
      // Keep the command while another button is still on screen.
      if (mounted.length === 0) unregister();
      else registerCommand("voice.dictate", dispatchShortcut);
    };
  }, [usable, targetRef]);

  if (!d.shown) return null;

  const listening = d.phase === "listening" || d.phase === "starting";
  const tip = !d.available
    ? (blockedReason ?? d.unavailableReason ?? "Checking whether voice input is available here…")
    : listening
      ? `Stop dictating (release, click, Escape or ${keys})`
      : `Dictate your ${what}: hold to talk, or click to start and again to stop (${keys}). Speech is turned into text on this computer; no audio is kept.`;

  return (
    <span style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
      <Button
        kind="secondary"
        size="compact"
        data-testid={testId}
        data-state={d.available ? d.phase : "unavailable"}
        aria-label={listening ? `Stop dictating your ${what}` : `Dictate your ${what}`}
        aria-pressed={listening}
        aria-disabled={!d.available}
        data-tip={tip}
        onPointerDown={(e) => {
          if (e.button !== 0 || !d.available) return;
          // Keep focus in the box, so the words can be edited straight away.
          e.preventDefault();
          // Letting go anywhere counts, even if the button moved under the pointer.
          e.currentTarget.setPointerCapture?.(e.pointerId);
          if (d.phase === "idle") {
            pressedAt.current = Date.now();
            d.start();
          } else {
            pressedAt.current = null;
            d.stop();
          }
        }}
        onPointerUp={() => {
          const at = pressedAt.current;
          pressedAt.current = null;
          if (at !== null && Date.now() - at >= HOLD_MS) d.stop();
        }}
        onPointerCancel={() => {
          if (pressedAt.current !== null) d.stop();
          pressedAt.current = null;
        }}
        onClick={(e) => {
          // A pointer press was handled above; this is Enter or Space.
          if (e.detail !== 0) return;
          if (d.available) d.toggle();
        }}
        style={{
          padding: "6px 9px",
          lineHeight: 0,
          ...(listening ? { borderColor: "var(--pnv-danger)", color: "var(--pnv-danger)", background: "var(--pnv-danger-tint)" } : {}),
          ...(d.available ? {} : { opacity: 0.5, cursor: "default" }),
        }}
      >
        <MicrophoneIcon />
      </Button>
      {/* Always in the page, so the change is announced (#617: VoiceOver says "Listening").
          Outside the button's own space, so nothing beside it moves while the microphone is open. */}
      <span
        role="status"
        aria-live="polite"
        data-testid={`${testId}-status`}
        style={{
          position: "absolute",
          ...(statusAt === "left" ? { right: "calc(100% + 8px)", top: "50%", transform: "translateY(-50%)" } : { bottom: "calc(100% + 4px)", right: 0 }),
          fontSize: "var(--pnv-fs-11)", width: "max-content", maxWidth: 320, textAlign: "right", pointerEvents: d.errorSettingsURL ? "auto" : "none",
        }}
      >
        {listening ? (
          <span
            data-testid={`${testId}-listening`}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "1px 8px",
              borderRadius: 10,
              background: "var(--pnv-danger)",
              color: "var(--pnv-on-primary)",
              fontWeight: 600,
              whiteSpace: "nowrap",
            }}
          >
            <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: 3, background: "currentColor" }} />
            Listening
          </span>
        ) : d.error ? (
          <span data-testid={`${testId}-error`} style={{ display: "inline-block", padding: "2px 6px", borderRadius: 4, background: "var(--pnv-surface)", border: "1px solid var(--pnv-border-faint)", color: "var(--pnv-text-muted)" }}>
            {d.error}
            {d.errorSettingsURL && (
              <>
                {" "}
                <a href={d.errorSettingsURL} style={{ color: "var(--pnv-primary)" }}>
                  Open System Settings
                </a>
              </>
            )}
          </span>
        ) : null}
      </span>
    </span>
  );
}

/** A microphone, in the text colour. */
function MicrophoneIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="7" y="2.5" width="6" height="10" rx="3" />
      <path d="M4.5 9.5a5.5 5.5 0 0 0 11 0" />
      <path d="M10 15v2.5" />
    </svg>
  );
}
