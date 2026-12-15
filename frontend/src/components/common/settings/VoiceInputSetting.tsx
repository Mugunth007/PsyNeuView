/**
 * Settings ▸ General ▸ Voice input (#617): the one switch for dictation.
 *
 * Off by default. The description says plainly where speech is processed;
 * once on, a line says what this computer will use, or why it can't. In a
 * Chrome that offers on-device recognition but hasn't downloaded it, the
 * download is offered here, as the user's own choice.
 */
import { useEffect, useState } from "react";

import { useShortcutKeys } from "@/shortcuts/useAppShortcuts";
import { HOSTED_VOICE_NOTE, useVoiceInputStore } from "@/stores/voiceInputStore";
import { installOnDeviceSpeech } from "@/utils/dictation/engines";
import { Button } from "../Button";

export function VoiceInputRow() {
  const enabled = useVoiceInputStore((s) => s.enabled);
  const setEnabled = useVoiceInputStore((s) => s.setEnabled);
  const hosted = useVoiceInputStore((s) => s.hosted);
  const engine = useVoiceInputStore((s) => s.engine);
  const unavailable = useVoiceInputStore((s) => s.unavailable);
  const checked = useVoiceInputStore((s) => s.checked);
  const check = useVoiceInputStore((s) => s.check);
  const keys = useShortcutKeys("voice.dictate");
  const [installing, setInstalling] = useState(false);
  const [installFailed, setInstallFailed] = useState(false);

  useEffect(() => {
    if (enabled && !checked) void check();
  }, [enabled, checked, check]);

  if (hosted) {
    return (
      <div data-testid="settings-voice-input" style={{ fontSize: "var(--pnv-fs-13)" }}>
        <span style={{ fontWeight: 500 }}>Dictate with your voice</span>
        <div data-testid="voice-input-hosted-note" style={{ fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-faint)", marginTop: 2 }}>
          {HOSTED_VOICE_NOTE}
        </div>
      </div>
    );
  }

  const install = async () => {
    setInstalling(true);
    setInstallFailed(false);
    const ok = await installOnDeviceSpeech();
    setInstalling(false);
    if (!ok) setInstallFailed(true);
    useVoiceInputStore.setState({ checked: false });
    void check();
  };

  return (
    <div data-testid="settings-voice-input" style={{ fontSize: "var(--pnv-fs-13)" }}>
      <label style={{ display: "flex", alignItems: "flex-start", gap: 6, cursor: "pointer" }}>
        <input
          type="checkbox"
          data-testid="setting-voice-input"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          style={{ marginTop: 2 }}
        />
        <span>
          <span style={{ fontWeight: 500 }}>Dictate with your voice</span>
          <span style={{ display: "block", fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-muted)", marginTop: 2, maxWidth: 560 }}>
            Shows a microphone button beside the AI assistant's message box and the diary's note box. Hold it and
            speak, or click it to start and again to stop (or press {keys} while typing in the box); Escape stops. The
            microphone is open only while you do. Your speech is turned into text on this computer only: in the Mac app by Apple's speech
            recognition, in Chrome by its on-device speech recognition. Nothing you say is sent anywhere, no audio is
            kept, and the text lands in the box for you to edit before you send or add it. PsyNeuLink names are written as in
            code ("transfer mechanism" becomes TransferMechanism).
          </span>
        </span>
      </label>
      {enabled && (
        <div data-testid="voice-input-status" style={{ marginLeft: 22, marginTop: 4, fontSize: "var(--pnv-fs-12)", color: engine ? "var(--pnv-success)" : "var(--pnv-text-muted)" }}>
          {!checked
            ? "Checking what this computer can use…"
            : engine
              ? `Here: ${engine.describe}.`
              : (unavailable?.message ?? "Voice input isn't available here.")}
        </div>
      )}
      {enabled && unavailable?.reason === "needs-download" && !/finished downloading/.test(unavailable.message) && (
        <div style={{ marginLeft: 22, marginTop: 4, display: "flex", alignItems: "center", gap: 8, fontSize: "var(--pnv-fs-12)" }}>
          <Button kind="small" data-testid="voice-input-install" disabled={installing} onClick={() => void install()}>
            {installing ? "Downloading…" : "Download on-device speech for English"}
          </Button>
          <span style={{ color: "var(--pnv-text-muted)" }}>
            {installFailed ? "The browser didn't install it." : "About 60 MB, once, from your browser's maker."}
          </span>
        </div>
      )}
    </div>
  );
}
