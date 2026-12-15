/**
 * Voice input (#617) in the diary's note box (#616).
 *
 * Fills the slot `DiaryPanel` keeps for it with the same press-to-talk
 * button the AI assistant's box has. A note that holds dictated text is
 * recorded with `source: "spoken"` and the engine's name, which the Markdown
 * export writes as "Note (spoken, Apple speech)". With voice input off there
 * is no button. While the diary is paused the button is grayed and takes
 * nothing, and pausing stops a dictation under way.
 */

import { useVoiceInputStore } from "@/stores/voiceInputStore";
import type { EngineKind } from "@/utils/dictation/engines";
import { DictateButton } from "./DictateButton";
import type { DictationTarget } from "./DiaryNoteBox";
import { setDiaryDictationControl } from "./DiaryPanel";

/** The speech engine, as a diary names it. */
export const DIARY_ENGINE_NAMES: Record<EngineKind, string> = {
  "mac-app": "Apple speech",
  "browser-on-device": "browser speech, on this computer",
};

function DiaryDictateButton({ target }: { target: DictationTarget }) {
  const kind = useVoiceInputStore((s) => s.engine?.kind);
  const engine = kind && DIARY_ENGINE_NAMES[kind];
  return (
    <DictateButton
      value={target.value}
      onChange={(v) => target.setDictated(v, { engine })}
      targetRef={target.targetRef}
      blockedReason={target.enabled ? null : "The diary is paused. Resume to dictate a note."}
      statusAt="left"
      testId="diary-note-dictate"
      what="note"
    />
  );
}

/** Once, at startup (App). Returns the function that takes it out again. */
export function installDiaryDictation(): () => void {
  setDiaryDictationControl((target) => <DiaryDictateButton target={target} />);
  return () => setDiaryDictationControl(null);
}
