/**
 * The model card: everything about the open model, in full (#422, #599).
 *
 * A click on the model's name in the toolbar opens it, as does a click on an
 * attention mark beside the name. It starts with whether you can edit the
 * model and, if not, why and what helps; then its format, where it comes
 * from, what autosave is doing, and its path. The toolbar's tags say some of
 * the same, and are hidden by default, so everything they did by a click is
 * here: Convert to Standard Format, Save a copy as…, Unlock, allowing edits to
 * your PsyNeuLink checkout or stopping them, and the autosave settings.
 *
 * It floats under the name, kept inside the window, so opening it moves
 * nothing.
 */

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/common/Button";
import { ConvertButton } from "@/components/common/DiagnosticPanel";
import { DialogHeader } from "@/components/common/dialog/DialogHeader";
import { useDismiss } from "@/components/common/dialog/useDismiss";
import { openSettings } from "@/components/common/settings/sections";
import { Z_MENU } from "@/constants/zLayers";
import { useModelAccess } from "@/hooks/useModelAccess";
import { useEditLockStore } from "@/stores/editLockStore";
import { useModelStore } from "@/stores/modelStore";
import { useNotificationStore } from "@/stores/notificationStore";
import { usePnlSourceStore } from "@/stores/pnlSourceStore";
import type { ModelAccess } from "@/utils/modelAccess";
import { FORMAT_EXPLANATION, FORMAT_NAME, convertNote, modelFormat } from "@/utils/modelFormat";
import { SOURCE_DESCRIPTION, abbreviateHome, type ModelIdentity } from "@/utils/modelTitle";
import { pnlVersionAndSource, type PsyNeuLinkInfo } from "@/utils/pnlSources";
import { requestSaveCopy } from "@/utils/saveRequest";
import { useAutosaveStatus } from "./AutosaveStatus";

const WIDTH = 420;
/** The least gap between the card and the window's edges. */
const EDGE = 8;

function Row({ name, children, testId }: { name: string; children: ReactNode; testId?: string }) {
  return (
    <div data-testid={testId} style={{ display: "grid", gridTemplateColumns: "96px 1fr", gap: 8, alignItems: "baseline" }}>
      <span style={{ color: "var(--pnv-text-hint)" }}>{name}</span>
      <span style={{ overflowWrap: "anywhere", minWidth: 0 }}>{children}</span>
    </div>
  );
}

function Detail({ children }: { children: ReactNode }) {
  return (
    <span style={{ display: "block", marginTop: 2, color: "var(--pnv-text-secondary)", lineHeight: 1.45 }}>{children}</span>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <span style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 6 }}>{children}</span>;
}

/** Whether you can edit, in one line, and the reason under it. */
export function editWords(
  access: ModelAccess,
  model: { workingCopy?: boolean; bundle?: boolean },
): { answer: string; reason: string | null } {
  const checkout = access.checkoutRoot ? ` at ${abbreviateHome(access.checkoutRoot)}` : "";
  const no = "No, this model is read only.";
  switch (access.reason) {
    case "managed":
      return {
        answer: no,
        reason:
          `This file is part of the PsyNeuLink that PsyNeuView installed from ${access.managedFrom}, which stays ` +
          "the same as where it came from. To change the model, save your own copy and work on that.",
      };
    case "checkout": {
      const also =
        access.ownRule === "protectedPermanently"
          ? " The file's own \"# PsyNeuView: protected permanently\" line keeps it read only after that too."
          : access.ownRule
            ? " This model is locked too: unlock it after that."
            : "";
      return {
        answer: no,
        reason: `It is in your PsyNeuLink checkout${checkout}, and you turned off edits to that checkout.${also}`,
      };
    }
    case "permanent":
      return {
        answer: no,
        reason:
          "Its file has a \"# PsyNeuView: protected permanently\" line near the top, which can't be unlocked here. " +
          "Save a copy to work on, or remove that line in another editor or with git.",
      };
    case "protected":
      return {
        answer: no,
        reason:
          "Its file has a \"# PsyNeuView: protected\" line near the top, so it opens locked. Unlocking it is " +
          "remembered for this file on this computer; the line stays in the file.",
      };
    case "lock":
      return {
        answer: no,
        reason:
          "It is locked: the graph, the Inspector and the code editor can't change it. Moving nodes is still fine." +
          (access.inCheckout ? " The other files in your PsyNeuLink checkout can still be edited." : ""),
      };
  }
  if (!access.known) return { answer: "Checking…", reason: null };
  if (access.editingPsyNeuLink) {
    return {
      answer: "Yes, and saving changes PsyNeuLink itself.",
      reason: `It is in your PsyNeuLink checkout${checkout}; your changes are saved to its files.`,
    };
  }
  if (model.bundle) return { answer: "Yes.", reason: "Save puts your changes back into the project bundle." };
  if (model.workingCopy) return { answer: "Yes.", reason: "This is your own copy; the original stays as it was." };
  return { answer: "Yes.", reason: null };
}

function EditRow({ identity, bundle, done }: { identity: ModelIdentity; bundle: boolean; done: () => void }) {
  const access = useModelAccess();
  const setMode = useEditLockStore((s) => s.setMode);
  const setProtected = usePnlSourceStore((s) => s.setProtected);
  const addNotification = useNotificationStore((s) => s.addNotification);
  const { answer, reason } = editWords(access, { workingCopy: identity.workingCopy, bundle });

  const unlock = async () => {
    if (!(await setMode("editable"))) addNotification("error", "Couldn't unlock this model.");
    done();
  };
  const allowCheckout = async (allow: boolean) => {
    if (!(await setProtected(!allow))) {
      addNotification("error", "Couldn't change whether your PsyNeuLink checkout can be edited.");
    }
    done();
  };

  const canUnlock = access.reason === "lock" || access.reason === "protected";
  const needsCopy = access.reason === "managed" || access.reason === "permanent";
  return (
    <Row name="Can you edit?" testId="model-card-edit">
      <strong style={{ fontWeight: 600 }}>{answer}</strong>
      {reason && <Detail>{reason}</Detail>}
      {(canUnlock || needsCopy || (access.inCheckout && access.known)) && (
        <Actions>
          {canUnlock && (
            <Button kind="secondary" size="slim" data-testid="model-card-unlock" onClick={() => void unlock()}>
              Unlock this model
            </Button>
          )}
          {needsCopy && <SaveCopyButton />}
          {access.inCheckout && access.known && (
            <Button
              kind="secondary"
              size="slim"
              data-testid="model-card-checkout-edits"
              onClick={() => void allowCheckout(access.reason === "checkout")}
              data-tip="For every file in the checkout. PsyNeuView remembers it per checkout."
            >
              {access.reason === "checkout" ? "Allow edits to this checkout" : "Turn off edits to this checkout"}
            </Button>
          )}
        </Actions>
      )}
    </Row>
  );
}

/** Opens the Save a copy as… dialog; the toolbar closes the card (ModelTitle.tsx). */
function SaveCopyButton() {
  return (
    <Button kind="secondary" size="slim" data-testid="model-card-save-copy" data-closes-model-card onClick={requestSaveCopy}>
      Save a copy as…
    </Button>
  );
}

function AutosaveRow() {
  const { enabled, seconds, block, status } = useAutosaveStatus();
  const words = !enabled
    ? { answer: "Off", reason: "The model is saved when you choose Save." }
    : status
      ? {
          answer: status.text,
          reason:
            block === "bundle"
              ? "A model opened from a project bundle is saved when you choose Save."
              : block === "codeError"
                ? "It waits while the code has an error, so a half-typed edit is never written. Save writes it anyway."
                : block === "diskChanged" || block === "externalChange"
                  ? "The file changed on disk since you opened or saved it. Choose Save to pick a version; autosave goes on after that."
                  : block === "locked"
                    ? "Unlock the model and it goes on."
                    : `It saves ${seconds} s after your last edit.`,
        }
      : { answer: "On", reason: "This file is read only, so there is nothing to save." };
  return (
    <Row name="Autosave" testId="model-card-autosave">
      <span data-testid="model-card-autosave-status">{words.answer}</span>
      <Detail>{words.reason}</Detail>
      <Actions>
        <Button
          kind="secondary"
          size="slim"
          data-testid="model-card-autosave-settings"
          data-closes-model-card
          onClick={() => openSettings("general")}
        >
          Autosave settings…
        </Button>
      </Actions>
    </Row>
  );
}

export function ModelCard({
  identity,
  bundleOrigin,
  onClose,
}: {
  identity: ModelIdentity;
  bundleOrigin?: string | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useDismiss(true, onClose);
  const [pnl, setPnl] = useState<PsyNeuLinkInfo | null>(null);
  const [copied, setCopied] = useState(false);
  // Whether the file is in the standard format (#523): the open model's text.
  const source = useModelStore((s) => s.source);
  const starConverted = useModelStore((s) => s.starImportConverted);
  const openPath = useModelStore((s) => s.filePath);
  const readOnly = useModelAccess().readOnly;
  const addNotification = useNotificationStore((s) => s.addNotification);
  const format = modelFormat(source, starConverted);

  useEffect(() => {
    let live = true;
    fetch("/api/settings/info")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => live && d && setPnl(d.psyneulink ?? null))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  // Inside the window, wherever the name is in a narrow toolbar.
  const [place, setPlace] = useState({ left: 0, maxHeight: 600 });
  useLayoutEffect(() => {
    const fit = () => {
      const around = ref.current?.parentElement?.getBoundingClientRect();
      if (!around) return;
      const width = Math.min(WIDTH, window.innerWidth - 2 * EDGE);
      const left = Math.max(EDGE, Math.min(around.left, window.innerWidth - EDGE - width));
      setPlace({ left: left - around.left, maxHeight: window.innerHeight - around.bottom - 6 - EDGE });
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const path = bundleOrigin ?? identity.path;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(path);
      setCopied(true);
    } catch {
      addNotification("error", "Couldn't copy the path.");
    }
  };
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(id);
  }, [copied]);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-labelledby="model-card-title"
      data-testid="model-card"
      tabIndex={-1}
      style={{
        position: "absolute",
        top: "calc(100% + 6px)",
        left: place.left,
        zIndex: Z_MENU,
        boxSizing: "border-box",
        width: WIDTH,
        maxWidth: `calc(100vw - ${2 * EDGE}px)`,
        maxHeight: place.maxHeight,
        display: "flex",
        flexDirection: "column",
        background: "var(--pnv-surface)",
        border: "1px solid var(--pnv-border)",
        borderRadius: 6,
        boxShadow: "var(--pnv-shadow-popover)",
        whiteSpace: "normal",
        textAlign: "left",
        cursor: "default",
        outline: "none",
      }}
    >
      <DialogHeader title="This model" titleId="model-card-title" onClose={onClose} compact />
      <div style={{ padding: "10px 12px 12px", display: "flex", flexDirection: "column", gap: 8, overflowY: "auto", minHeight: 0, fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text)" }}>
        {/* Pressing a button can take that button away: the keyboard stays in the card. */}
        <EditRow identity={identity} bundle={!!bundleOrigin} done={() => ref.current?.focus()} />
        {format && (
          <Row name="Format" testId="model-card-format">
            <strong style={{ fontWeight: 600 }}>{FORMAT_NAME[format]}</strong>
            <Detail>
              {FORMAT_EXPLANATION[format]}
              {format !== "standard" && ` ${convertNote(readOnly)}`}
            </Detail>
            {format !== "standard" && openPath && !readOnly && (
              <Actions>
                <ConvertButton filePath={openPath} compact testId="model-card-convert" />
              </Actions>
            )}
          </Row>
        )}
        {identity.title && <Row name="Name" testId="model-card-label">{identity.title}</Row>}
        <Row name="From" testId="model-card-source">
          {bundleOrigin ? "A PsyNeuView project bundle (.pnlproject)" : SOURCE_DESCRIPTION[identity.source]}
        </Row>
        <AutosaveRow />
        <Row name="File"><span style={{ fontFamily: "var(--pnv-font-mono)" }}>{identity.file}</span></Row>
        <Row name="Full path" testId="model-card-path">
          {abbreviateHome(path)}
          <Actions>
            <Button kind="secondary" size="slim" data-testid="model-card-copy-path" onClick={() => void copy()}>
              {copied ? "Copied" : "Copy path"}
            </Button>
          </Actions>
        </Row>
        {identity.workingCopy && identity.original && !bundleOrigin && (
          <Row name="Working copy" testId="model-card-working-copy">
            Your editable copy, in {abbreviateHome(identity.path.replace(/\/[^/]*$/, ""))}. Made from{" "}
            {abbreviateHome(identity.original)}.
          </Row>
        )}
        <Row name="PsyNeuLink" testId="model-card-pnl">
          {pnl ? pnlVersionAndSource(pnl) : "…"}
        </Row>
      </div>
    </div>
  );
}
