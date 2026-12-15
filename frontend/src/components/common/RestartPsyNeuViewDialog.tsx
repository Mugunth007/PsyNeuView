/**
 * Restart PsyNeuView? (#729): asked by Help ▸ Restart PsyNeuView when the
 * editor has unsaved changes and Versions (#722) is off. Restarting reloads
 * the page, so the question is the one closing a document asks: Save, Don't
 * save, or Cancel. Nothing is lost without that answer
 * (utils/restartPsyNeuView.ts).
 *
 * The same question, in its own words, comes before a restart to update the
 * app (PsyNeuView-MacApp#130).
 *
 * Closes the shared ways (#1289): the × in its header, Escape and a click
 * outside, all of which are Cancel.
 */

import { useModelStore } from "@/stores/modelStore";
import { answerRestartPrompt, useRestartPromptStore } from "@/utils/restartPsyNeuView";
import { Z_DIALOG } from "@/constants/zLayers";
import { Button } from "./Button";
import { DialogHeader } from "./dialog/DialogHeader";
import { useDismiss } from "./dialog/useDismiss";

/** Drawn by App; renders nothing until Restart PsyNeuView asks. */
export function RestartPsyNeuViewDialog() {
  const open = useRestartPromptStore((s) => s.open);
  if (!open) return null;
  return <RestartPrompt />;
}

function RestartPrompt() {
  const update = useRestartPromptStore((s) => s.purpose === "update");
  const busy = useRestartPromptStore((s) => s.busy);
  const error = useRestartPromptStore((s) => s.error);
  const filePath = useModelStore((s) => s.filePath);
  const name = filePath ? filePath.split(/[\\/]/).pop() : "this model";
  const cancel = () => {
    if (!busy) void answerRestartPrompt("cancel");
  };
  useDismiss(true, cancel);

  return (
    <div
      data-testid="restart-psyneuview-backdrop"
      style={{
        position: "fixed", inset: 0, zIndex: Z_DIALOG, display: "flex",
        alignItems: "center", justifyContent: "center", background: "var(--pnv-scrim)",
      }}
      onClick={cancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="restart-psyneuview-title"
        data-testid="restart-psyneuview"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(460px, 94%)", display: "flex", flexDirection: "column",
          background: "var(--pnv-surface)", borderRadius: 8, boxShadow: "var(--pnv-shadow-dialog)", overflow: "hidden",
        }}
      >
        <DialogHeader title={update ? "Save your changes before updating?" : "Save your changes before restarting?"} titleId="restart-psyneuview-title" onClose={cancel} />
        <div style={{ padding: "10px 16px", fontSize: "var(--pnv-fs-13)", lineHeight: 1.5, color: "var(--pnv-text-body)" }}>
          <div data-testid="restart-psyneuview-explain">
            <strong>{name}</strong> has changes that aren&apos;t saved.{" "}
            {update
              ? "The update is ready. PsyNeuView closes to install it and opens again, so unsaved changes would be lost."
              : "Restarting PsyNeuView restarts its server and reloads this window, so unsaved changes would be lost."}
          </div>
          {error && (
            <div data-testid="restart-psyneuview-error" style={{ marginTop: 8, color: "var(--pnv-danger)" }}>
              {error}
            </div>
          )}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "10px 16px", borderTop: "1px solid var(--pnv-border-faint)" }}>
          <Button kind="secondary" onClick={cancel} disabled={busy} data-testid="restart-psyneuview-cancel">
            Cancel
          </Button>
          <Button
            kind="secondary"
            onClick={() => void answerRestartPrompt("dont-save")}
            disabled={busy}
            data-testid="restart-psyneuview-dont-save"
            data-tip="Restart without saving: the unsaved changes are lost"
          >
            Don&apos;t save
          </Button>
          <Button
            kind="primary"
            onClick={() => void answerRestartPrompt("save")}
            disabled={busy}
            data-testid="restart-psyneuview-save"
          >
            {busy ? "Restarting…" : "Save"}
          </Button>
        </div>
      </div>
    </div>
  );
}
