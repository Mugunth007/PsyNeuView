/**
 * The "Trial set" selector at the top of the Run and Learn tabs (#673).
 *
 * Always shown, even when the code declares no set: it lists the sets in the
 * code (module-level dicts in the shape PsyNeuLink takes, #1216) and "Typed
 * trials (not saved)", the trials as typed in the tab. Its Set ▾ menu writes
 * the sets into the code, each change one Undo step:
 *
 *   New set…                      a set of one trial of zeros
 *   Save these trials as a set…   the typed trials, under a name
 *   Duplicate… / Rename… / Delete the chosen set
 *   Import trials from a file…    CSV, YAML or JSON, previewed first; the
 *                                 Mac app's own file picker there
 *   Export as CSV / YAML          the chosen set, or the typed trials
 *
 * A hint under it says where sets live, linking the docs page.
 */

import { useEffect, useRef, useState, type CSSProperties } from "react";

import { Z_MENU } from "@/constants/zLayers";
import { menuRowColours, toggleColours } from "@/components/common/toolbarStyles";
import { useDismiss } from "@/components/common/dialog/useDismiss";
import type { InputSet } from "@/types/model";
import { useEditLockStore } from "@/stores/editLockStore";
import { useModelStore } from "@/stores/modelStore";
import { useNotificationStore } from "@/stores/notificationStore";
import { hasFileBridge, pickOpenPath } from "@/utils/fileBridge";
import { record as recordActivity } from "@/utils/activityLog";
import {
  TRIAL_SETS_DOC,
  changeTrialSet,
  exportTrialsText,
  freeName,
  parseTrialsFile,
  takenNames,
  type ParsedTrials,
  type TrialSetNode,
  type TrialsPayload,
} from "@/utils/trialSets";
import { exportAndTell } from "@/utils/exportAndTell";
import { TrialImportDialog, TrialSetNameDialog } from "./TrialSetDialogs";

/** "" in the selector: the trials as typed, not saved in the code. */
export const TYPED = "";

interface Props {
  kind: InputSet["kind"];
  /** The sets for the composition the tab uses. */
  sets: InputSet[];
  /** The set chosen, or TYPED. */
  value: string;
  onChoose: (name: string) => void;
  /**
   * The set the tab should show once the code is re-read: a set just
   * written, or TYPED to keep the trials as they are. The tab clears it when
   * it has; null also when the change failed.
   */
  onExpect: (name: string | null) => void;
  /** The composition's variable, which the set's nodes belong to. */
  composition: string | null;
  nodes: TrialSetNode[];
  /** The typed trials, or why they can't be saved yet. */
  typed: () => TrialsPayload | string;
  /** One trial of zeros, for New set. */
  blank: () => TrialsPayload;
  /** Put trials read from a file into the tab. */
  onLoad: (parsed: ParsedTrials) => void;
  disabled?: boolean;
  testId: string;
  labelStyle?: CSSProperties;
  selectStyle?: CSSProperties;
}

type Dialog =
  | { kind: "name"; title: string; message: string; initial: string; confirm: string; run: (name: string) => Promise<string | null> }
  | { kind: "import"; parsed: ParsedTrials };

const TAB = { run: "Run", learn: "Learn" } as const;
const SHAPE = { run: "Composition.run", learn: "Composition.learn" } as const;

export function TrialSetBar(props: Props) {
  const { kind, sets, value, onChoose, onExpect, composition, nodes, disabled, testId } = props;
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const viewOnly = useEditLockStore((s) => s.mode === "viewOnly");
  const notify = useNotificationStore((s) => s.addNotification);
  const chosen = sets.find((s) => s.name === value);
  const canWrite = !viewOnly && !!composition;

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [menuOpen]);
  useDismiss(menuOpen, () => setMenuOpen(false));

  /** Make one change, then have the tab show `show` once the code is re-read. */
  const write = async (changes: Record<string, unknown>, description: string, show: string) => {
    onExpect(show);
    const why = await changeTrialSet(changes, description);
    // On success the tab takes the expectation when the code is re-read.
    if (why) {
      onExpect(null);
      return why;
    }
    setDialog(null);
    return null;
  };

  const saveAs = (payload: TrialsPayload, name: string, description: string) =>
    write(
      {
        action: "add_trial_set",
        name,
        kind,
        composition,
        inputs: payload.inputs,
        ...(kind === "learn" ? { targets: payload.targets ?? {}, epochs: payload.epochs } : {}),
        node_names: Object.fromEntries(nodes.map((n) => [n.varName, n.name])),
        existing_sets: useModelStore.getState().inputSets.map((s) => s.name),
      },
      description,
      name,
    );

  const askName = (title: string, message: string, initial: string, confirm: string, run: (name: string) => Promise<string | null>) =>
    setDialog({ kind: "name", title, message, initial, confirm, run });

  const where = `It's written into the model's code as a dictionary in the shape ${SHAPE[kind]} takes, after the composition is built.`;

  const actions = {
    newSet: () =>
      askName("New trial set", `A set of one trial, every input 0, to fill in. ${where}`, freeName("trials", takenNames()), "Create", (name) =>
        saveAs(props.blank(), name, `Created trial set ${name}`),
      ),
    save: () => {
      const payload = props.typed();
      if (typeof payload === "string") {
        notify("error", payload);
        return;
      }
      askName("Save these trials as a set", `The trials in the ${TAB[kind]} tab, kept under a name. ${where}`, freeName("my_trials", takenNames()), "Save", (name) =>
        saveAs(payload, name, `Saved trials as set ${name}`),
      );
    },
    duplicate: () =>
      chosen &&
      askName("Duplicate trial set", `A copy of ${chosen.name}, written just after it in the code.`, freeName(`${chosen.name}_copy`, takenNames()), "Duplicate", (name) =>
        write({ action: "duplicate_trial_set", name: chosen.name, new_name: name }, `Duplicated trial set ${chosen.name}`, name),
      ),
    rename: () =>
      chosen &&
      askName("Rename trial set", `A new name for ${chosen.name}. Every use of it in the code is renamed too.`, chosen.name, "Rename", (name) =>
        write({ action: "rename_trial_set", name: chosen.name, new_name: name }, `Renamed trial set ${chosen.name} to ${name}`, name),
      ),
    remove: async () => {
      if (!chosen) return;
      const why = await write({ action: "delete_trial_set", name: chosen.name }, `Deleted trial set ${chosen.name}`, TYPED);
      if (why) notify("error", why);
      else notify("info", `Deleted ${chosen.name} from the code; its trials stay in the tab, not saved. Undo brings it back.`);
    },
    importFile: async () => {
      try {
        if (hasFileBridge()) {
          const path = await pickOpenPath({
            extensions: ["csv", "tsv", "txt", "yaml", "yml", "json"],
            message: `Choose a CSV, YAML or JSON file of trials for the ${TAB[kind]} tab`,
          });
          if (!path) return;
          setDialog({ kind: "import", parsed: await parseTrialsFile({ path, nodes, kind }) });
        } else {
          fileRef.current?.click();
        }
      } catch (e) {
        notify("error", (e as Error).message);
      }
    },
    exportAs: async (format: "csv" | "yaml") => {
      try {
        const payload = chosen
          ? { inputs: chosen.inputs, targets: chosen.targets, epochs: chosen.epochs }
          : props.typed();
        if (typeof payload === "string") {
          notify("error", payload);
          return;
        }
        const name = chosen?.name ?? "typed_trials";
        const text = await exportTrialsText({ format, kind, name, nodes, ...payload });
        await exportAndTell("the trials", `${name}.${format}`, text, format === "csv" ? "text/csv" : "application/yaml");
      } catch (e) {
        notify("error", (e as Error).message);
      }
    },
  };

  const items: { id: string; label: string; title: string; run: () => void; off?: boolean; gap?: boolean }[] = [
    { id: "new", label: "New set…", title: "Write a new set of one trial into the code", run: actions.newSet, off: !canWrite },
    { id: "save", label: "Save these trials as a set…", title: "Write the trials in this tab into the code as a set", run: actions.save, off: !canWrite },
    { id: "duplicate", label: "Duplicate…", title: "Copy the chosen set under a new name", run: actions.duplicate, off: !canWrite || !chosen },
    { id: "rename", label: "Rename…", title: "Rename the chosen set and every use of it", run: actions.rename, off: !canWrite || !chosen },
    { id: "delete", label: "Delete", title: "Remove the chosen set from the code (Undo brings it back)", run: () => void actions.remove(), off: !canWrite || !chosen },
    { id: "import", label: "Import trials from a file…", title: "Read trials from a CSV, YAML or JSON file, with a preview", run: () => void actions.importFile(), gap: true },
    { id: "export-csv", label: "Export as CSV", title: "Save the chosen set (or the typed trials) as a CSV file", run: () => void actions.exportAs("csv") },
    { id: "export-yaml", label: "Export as YAML", title: "Save the chosen set (or the typed trials) as a YAML file", run: () => void actions.exportAs("yaml") },
  ];

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 6, alignSelf: "stretch" }}>
        <label style={props.labelStyle} data-tip={`Trial sets are dictionaries in the model's code, in the shape ${SHAPE[kind]} takes`}>
          Trial set
          <select
            data-testid={testId}
            value={value}
            onChange={(e) => onChoose(e.target.value)}
            disabled={disabled}
            style={{ maxWidth: 220, ...props.selectStyle }}
          >
            {sets.map((set) => (
              <option key={set.name} value={set.name}>
                {set.name}
              </option>
            ))}
            <option value={TYPED}>Typed trials (not saved)</option>
          </select>
        </label>
        <div ref={menuRef} style={{ position: "relative", display: "flex", alignSelf: "stretch" }}>
          <button
            type="button"
            data-testid={`${kind}-trial-set-menu-button`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            disabled={disabled}
            onClick={() => {
              if (!menuOpen) recordActivity("menu", `${TAB[kind]} ▸ Trial set menu opened`);
              setMenuOpen((o) => !o);
            }}
            data-tip="New, save, duplicate, rename, delete, import and export trial sets"
            style={{ fontSize: "var(--pnv-fs-12)", padding: "0 8px", borderRadius: 4, cursor: "pointer", whiteSpace: "nowrap", ...toggleColours(menuOpen) }}
          >
            Set {"▾"}
          </button>
          {menuOpen && (
            <div
              role="menu"
              data-testid="trial-set-menu"
              style={{
                position: "absolute",
                top: "calc(100% + 4px)",
                left: 0,
                zIndex: Z_MENU,
                minWidth: 230,
                background: "var(--pnv-surface)",
                border: "1px solid var(--pnv-border)",
                borderRadius: 6,
                boxShadow: "var(--pnv-shadow-popover)",
                padding: 4,
              }}
            >
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  data-testid={`trial-set-menu-${item.id}`}
                  disabled={item.off}
                  data-tip={item.off && viewOnly ? "This model is view only" : item.title}
                  onClick={() => {
                    recordActivity("menu", `${TAB[kind]} ▸ Trial set ▸ ${item.label}`);
                    setMenuOpen(false);
                    item.run();
                  }}
                  style={{
                    width: "100%",
                    fontSize: "var(--pnv-fs-12)",
                    textAlign: "left",
                    padding: "5px 8px",
                    border: "none",
                    borderRadius: 4,
                    ...menuRowColours(false),
                    cursor: item.off ? "default" : "pointer",
                    opacity: item.off ? 0.5 : 1,
                    marginTop: item.gap ? 4 : 0,
                    borderTop: item.gap ? "1px solid var(--pnv-border-faint)" : undefined,
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          data-testid={`${kind}-trial-file-input`}
          accept=".csv,.tsv,.txt,.yaml,.yml,.json"
          style={{ display: "none" }}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            try {
              setDialog({ kind: "import", parsed: await parseTrialsFile({ text: await f.text(), filename: f.name, nodes, kind }) });
            } catch (err) {
              notify("error", (err as Error).message);
            }
          }}
        />
      </div>
      {dialog?.kind === "name" && (
        <TrialSetNameDialog
          title={dialog.title}
          message={dialog.message}
          initial={dialog.initial}
          taken={takenNames()}
          confirm={dialog.confirm}
          onSubmit={dialog.run}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "import" && (
        <TrialImportDialog
          parsed={dialog.parsed}
          nodes={nodes}
          tabName={TAB[kind]}
          taken={takenNames()}
          canWrite={canWrite}
          onLoad={() => {
            props.onLoad(dialog.parsed);
            setDialog(null);
          }}
          onSave={(name) =>
            saveAs(
              { inputs: dialog.parsed.inputs, targets: dialog.parsed.targets, epochs: dialog.parsed.epochs ?? undefined },
              name,
              `Imported ${dialog.parsed.filename} as trial set ${name}`,
            )
          }
          onCancel={() => setDialog(null)}
        />
      )}
    </>
  );
}

/** The line under the selector: where sets live, and the docs page. */
export function TrialSetHint({ kind }: { kind: InputSet["kind"] }) {
  return (
    <div data-testid={`${kind}-trial-set-hint`} style={{ fontSize: "var(--pnv-fs-11)", color: "var(--pnv-text-hint)", marginTop: 2 }}>
      Trial sets are dictionaries in your model's code.{" "}
      <a href={TRIAL_SETS_DOC} target="_blank" rel="noreferrer" style={{ color: "var(--pnv-primary-text)" }}>
        Learn more
      </a>
    </div>
  );
}
