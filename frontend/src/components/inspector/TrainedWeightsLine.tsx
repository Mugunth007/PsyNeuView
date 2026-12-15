/**
 * "Weights: learned (50 epochs)" or "Weights: as written in the code" (#672).
 *
 * One line, in the Learn and Run tabs, saying which weights the model's next
 * Run or Learn uses: what the display shows must be accurate
 * (docs/design-principles.md). Learned weights persist, as in PsyNeuLink:
 * a Run after a Learn uses them and another Learn continues from them.
 *
 *   - Reset to the code's weights: drops them.
 *   - Save trained weights (Learn tab): writes `<model>.weights.yaml` beside
 *     the model, offered when it is next opened.
 *   - Export (Learn tab): the weights as a CSV or YAML file.
 */

import { useEffect, useState } from "react";
import { Button } from "@/components/common/Button";
import { selectExecPath, useModelStore } from "@/stores/modelStore";
import { useNotificationStore } from "@/stores/notificationStore";
import { useTrainedWeights, weightsLabel, type WeightsStatus } from "@/stores/trainedWeightsStore";
import { isLearnable } from "@/utils/learnPlan";
import { changedInputs, INPUT_WORDS, useInputVersions } from "@/stores/computedFrom";
import { cachedSourceHash } from "@/utils/sourceHash";
import { exportAndTell } from "@/utils/exportAndTell";

async function post(url: string, filePath: string): Promise<WeightsStatus & Record<string, unknown>> {
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ file_path: filePath }),
  });
  const data = await resp.json().catch(() => null);
  if (!resp.ok) throw new Error(data?.detail ?? resp.statusText);
  return data;
}

export function TrainedWeightsLine({ tab }: { tab: "learn" | "run" }) {
  const filePath = useModelStore((s) => s.filePath);
  const execPath = useModelStore(selectExecPath);
  const source = useModelStore((s) => s.source);
  const status = useTrainedWeights((s) => (s.path === filePath ? s.status : null));
  const refresh = useTrainedWeights((s) => s.refresh);
  const setStatus = useTrainedWeights((s) => s.set);
  const addNotification = useNotificationStore((s) => s.addNotification);
  const [busy, setBusy] = useState(false);
  // The Run tab says it only for a model that can learn: any other runs with
  // its code's weights, always.
  const canLearn = useModelStore((s) => s.compositionNames.some((n) => isLearnable(s.compositionMeta[n])));

  // Again after an edit, once typing pauses: edited code starts from its own
  // weights (#672). A cheap request (a hash and a small file), but not one
  // per keystroke.
  useEffect(() => {
    const t = window.setTimeout(() => void refresh(filePath, execPath), 600);
    return () => window.clearTimeout(t);
  }, [filePath, execPath, source, refresh]);

  const learned = !!status && status.inUse !== "code";
  // #674: what has changed since the training these weights came from. The
  // weights stay in use (a code change sets them aside on the server); this
  // says so rather than leave it to be guessed.
  const from = useTrainedWeights((s) => (s.path === filePath ? s.computedFrom : null));
  const activeComposition = useModelStore((s) => s.activeComposition);
  const learnVersion = useInputVersions((s) => s.versions.learnSettings ?? null);
  const since = learned && from
    ? changedInputs(from, { code: cachedSourceHash(source), composition: activeComposition, learnSettings: learnVersion })
        .filter((k) => k !== "code" || !status?.codeChanged)
    : [];
  if (!filePath || (tab === "run" && !canLearn && !learned)) return null;

  const act = async (what: "reset" | "save" | "keep") => {
    setBusy(true);
    try {
      // Keep applies to the code that will run (unsaved edits included).
      const out = await post(`/api/model/weights/${what}`, what === "keep" ? execPath ?? filePath : filePath);
      setStatus(filePath, out);
      if (what === "save") {
        const files = (out.files as string[] | undefined) ?? [];
        const names = files.map((f) => f.split("/").pop()).join(" and ");
        addNotification("success", `Saved the trained weights to ${names}, beside the model.`, 6000);
      } else if (what === "reset") {
        addNotification("info", "Reset to the code's weights. The next Run or Learn starts from them.", 5000);
      }
    } catch (e) {
      const doing = { save: "save the trained weights", reset: "reset the weights", keep: "keep the learned weights" }[what];
      addNotification("error", `Couldn't ${doing}: ${e instanceof Error ? e.message : e}`);
    } finally {
      setBusy(false);
    }
  };

  const exportAs = async (format: "csv" | "yaml") => {
    try {
      const resp = await fetch(`/api/model/weights/export?file_path=${encodeURIComponent(filePath)}&format=${format}`);
      if (!resp.ok) throw new Error((await resp.json().catch(() => null))?.detail ?? resp.statusText);
      const stem = (filePath.split("/").pop() ?? "model").replace(/\.py$/, "");
      await exportAndTell("the trained weights", `${stem}.weights.${format}`, await resp.text(), format === "csv" ? "text/csv" : "application/yaml");
    } catch (e) {
      addNotification("error", `Couldn't export the weights: ${e instanceof Error ? e.message : e}`);
    }
  };

  return (
    <div
      data-testid={`${tab}-weights-line`}
      style={{
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 8,
        marginBottom: 8,
        fontSize: "var(--pnv-fs-12)",
        color: "var(--pnv-text-secondary)",
      }}
    >
      <span
        data-testid={`${tab}-weights-status`}
        data-tip={
          learned
            ? `Every Run and Learn of this model uses these weights until you reset them or quit the app. Projections: ${(status?.projections ?? []).join(", ")}`
            : "The weights the model's code sets. A Learn changes them; the next Run and Learn then use the learned weights."
        }
      >
        {weightsLabel(status)}
        {learned && status?.codeChanged && (
          <span data-testid={`${tab}-weights-code-changed`} style={{ color: "var(--pnv-warning)" }}>
            {" "}· trained on earlier code, matched by projection name and shape
          </span>
        )}
      </span>
      {since.length > 0 && (
        <span data-testid={`${tab}-weights-since`} data-because={since.join(" ")} style={{ color: "var(--pnv-text-hint)" }}>
          · since this training, {INPUT_WORDS[since[0]]}
        </span>
      )}
      {!learned && status?.setAside && (
        <>
          <span data-testid={`${tab}-weights-set-aside`} style={{ color: "var(--pnv-warning)" }}>
            · the code has changed since the last Learn ({status.setAside.epochs} epochs), so it starts from the code's weights
          </span>
          <Button
            kind="link"
            disabled={busy}
            data-testid={`${tab}-weights-keep`}
            data-tip="Use the learned weights with the edited code. Each projection is matched by name and shape; any that no longer fit keep the code's weights."
            onClick={() => void act("keep")}
          >
            Keep using the learned weights
          </Button>
        </>
      )}
      {status?.notKept && (
        <span data-testid={`${tab}-weights-not-kept`} style={{ color: "var(--pnv-warning)" }}>{status.notKept}</span>
      )}
      {learned && (
        <Button
          kind="link"
          disabled={busy}
          data-testid={`${tab}-weights-reset`}
          data-tip="Forget the learned weights: the next Run and Learn use the weights the code sets"
          onClick={() => void act("reset")}
        >
          Reset to the code's weights
        </Button>
      )}
      {learned && tab === "learn" && (
        <>
          <Button
            kind="link"
            disabled={busy}
            data-testid="learn-weights-save"
            data-tip="Write them beside the model, in <model>.weights.yaml; the next time the model opens you're asked whether to use them"
            onClick={() => void act("save")}
          >
            Save trained weights
          </Button>
          <span>Export</span>
          <Button kind="link" data-testid="learn-weights-export-csv" data-tip="Save the weights as a CSV file" onClick={() => void exportAs("csv")}>
            CSV
          </Button>
          <Button kind="link" data-testid="learn-weights-export-yaml" data-tip="Save the weights as a YAML file" onClick={() => void exportAs("yaml")}>
            YAML
          </Button>
        </>
      )}
    </div>
  );
}
