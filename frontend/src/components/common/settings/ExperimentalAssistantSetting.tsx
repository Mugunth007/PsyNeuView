/**
 * Settings ▸ Developer ▸ AI assistant (experimental) (#179, #200).
 *
 * The one switch that makes the AI assistant present. Off by default, and
 * off means absent: no Assistant tab, no AI assistant section, no assistant
 * route on the backend. Turning it on shows the warning (not yet
 * security-reviewed) and asks for an explicit Turn on; it takes effect when
 * PsyNeuView restarts, and the setting says so. Turning it off takes effect
 * at once.
 */
import { useEffect } from "react";
import { useAssistantStore } from "@/stores/assistantStore";
import { useExperimentalStore } from "@/stores/experimentalStore";
import { Button } from "../Button";
import { DeveloperBadge } from "../DeveloperBadge";
import { Group, SettingLabel, errorStyle, mutedStyle } from "./shared";

const warningBoxStyle = {
  border: "1px solid var(--pnv-warning)",
  background: "var(--pnv-warning-tint)",
  borderRadius: 6,
  padding: "8px 10px",
  maxWidth: 560,
  marginTop: 8,
} as const;

export function ExperimentalAssistantSetting() {
  const { assistant, warning, confirming, error, saving, load, setAssistant, confirmOn, cancelOn } = useExperimentalStore();
  useEffect(() => void load(), [load]);
  // Never offered where the deployment can't have it (a container or hosted server).
  if (!assistant?.available) return null;

  const toggle = async (on: boolean) => {
    await setAssistant(on);
    if (!on) {
      // Off at once: the tab and the section go now, not at the restart.
      useAssistantStore.setState({ available: false });
    }
  };

  return (
    <Group id="assistant-experimental" title="AI assistant (experimental)" badge={<DeveloperBadge audience="developers" />}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
        <input
          id="experimental-assistant-toggle"
          data-testid="setting-experimental-assistant"
          type="checkbox"
          checked={assistant.enabled || confirming}
          disabled={assistant.forced || saving || confirming}
          onChange={(e) => void toggle(e.target.checked)}
          style={{ marginTop: 3 }}
        />
        <SettingLabel title="AI assistant (experimental, not yet security-reviewed)" htmlFor="experimental-assistant-toggle">
          <p style={{ margin: 0 }}>
            Adds the AI assistant: an Assistant tab and an AI assistant section in Settings, where you connect Claude,
            ChatGPT or another model. Off by default; while it is off, none of it is there.
          </p>
        </SettingLabel>
      </div>

      {confirming && (
        <div data-testid="experimental-assistant-warning" role="alertdialog" aria-label="Turn on the AI assistant?" style={warningBoxStyle}>
          <p style={{ margin: "0 0 8px" }}>{warning}</p>
          <div style={{ display: "flex", gap: 8 }}>
            <Button kind="primary" data-testid="experimental-assistant-confirm" disabled={saving} onClick={() => void confirmOn()}>
              Turn on
            </Button>
            <Button kind="secondary" data-testid="experimental-assistant-cancel" onClick={cancelOn}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {!confirming && assistant.restart_needed && (
        <div data-testid="experimental-assistant-restart" style={warningBoxStyle}>
          <strong>Restart PsyNeuView to start the assistant.</strong> Quit PsyNeuView and open it again (or restart the
          server you started). It then appears as an Assistant tab and in Settings ▸ AI assistant.
        </div>
      )}
      {!confirming && !assistant.enabled && assistant.active === false && hasStaleRoutes(assistant) && (
        <div data-testid="experimental-assistant-off" style={{ ...mutedStyle, marginTop: 8 }}>
          Off now: the assistant can't be reached. It is removed completely the next time PsyNeuView starts.
        </div>
      )}
      {assistant.forced && (
        <div style={{ ...mutedStyle, marginTop: 8 }}>
          Set by PSYNEUVIEW_ASSISTANT_EXPERIMENTAL when PsyNeuView started, so it can't be changed here.
        </div>
      )}
      {error && <div style={{ ...errorStyle, marginTop: 6 }}>{error}</div>}
    </Group>
  );
}

/** Turned off since this start: its routes are closed, and gone at the next start. */
function hasStaleRoutes(a: { enabled: boolean; started_on: boolean }): boolean {
  return a.started_on && !a.enabled;
}
