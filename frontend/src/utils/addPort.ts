/**
 * Add a port to a mechanism, or remove one (#656): the choices and the calls.
 *
 * A mechanism's ports are arguments of its constructor in PsyNeuLink:
 * `input_ports=[...]` (sizes in `input_shapes=`), `output_ports=[...]`,
 * `control_signals=[...]` on a ControlMechanism and `gating_signals=[...]` on
 * a GatingMechanism. "Add port" writes the new one into that list, keeping the
 * mechanism's current ports, through the structural-change route: the backend
 * builds the model and puts the file back with PsyNeuLink's reason when it
 * doesn't build, and one Undo takes a made change back. "Remove port" is
 * offered for the ports the code itself writes.
 */

import { create } from "zustand";

import { useModelStore } from "@/stores/modelStore";
import { useNotificationStore } from "@/stores/notificationStore";
import { useStatusStore } from "@/stores/statusStore";
import { editModel } from "@/utils/modelEdit";

export type AddPortKind = "input" | "output" | "control" | "gating";

export const PORT_KIND_LABELS: Record<AddPortKind, string> = {
  input: "Input port",
  output: "Output port",
  control: "Control signal",
  gating: "Gating signal",
};

/** The constructor argument each kind is written in, for the dialog's note. */
export const PORT_KIND_ARGS: Record<AddPortKind, string> = {
  input: "input_ports",
  output: "output_ports",
  control: "control_signals",
  gating: "gating_signals",
};

export const PORT_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/**
 * The kinds of port a mechanism of this class takes: input and output ports
 * on every mechanism, plus control signals on a control mechanism and gating
 * signals on a gating mechanism (in PsyNeuLink a GatingMechanism is a kind of
 * ControlMechanism, but its signals are gating signals).
 */
export function portKindsFor(type: string | undefined): AddPortKind[] {
  const t = type ?? "";
  const kinds: AddPortKind[] = ["input", "output"];
  if (/Gating/.test(t)) kinds.push("gating");
  else if (/Control/.test(t)) kinds.push("control");
  return kinds;
}

export interface PortTarget {
  nodeId: string;
  varName: string;
  label: string;
  type: string;
  inputPorts: { name: string; shape: number[] }[];
  outputPorts: { name: string; shape: number[] }[];
}

/** The mechanism a node is, as "Add port" needs it, or null for one it can't take. */
export function portTarget(nodeId: string): PortTarget | null {
  const { nodes, lineMap } = useModelStore.getState();
  const node = nodes.find((n) => n.id === nodeId);
  if (!node || node.type !== "mechanismNode") return null;
  const d = node.data as {
    varName?: string;
    label?: string;
    type?: string;
    inputPorts?: PortTarget["inputPorts"];
    outputPorts?: PortTarget["outputPorts"];
  };
  // Only a mechanism the code makes itself (a declaration to write into),
  // and not a collapsed composition drawn as a node.
  if (!d.varName || !(d.varName in lineMap) || d.type === "Composition") return null;
  return {
    nodeId,
    varName: d.varName,
    label: d.label || d.varName,
    type: d.type || "",
    inputPorts: d.inputPorts || [],
    outputPorts: d.outputPorts || [],
  };
}

/** The current ports of a kind: control and gating signals are the mechanism's output ports. */
export function existingPorts(target: PortTarget, kind: AddPortKind) {
  return kind === "input" ? target.inputPorts : target.outputPorts;
}

/** A name for the new port that isn't taken: new_input_1, new_output_1, … */
export function nextPortName(kind: AddPortKind, taken: string[]): string {
  const prefix = { input: "new_input", output: "new_output", control: "new_control", gating: "new_gate" }[kind];
  const used = new Set(taken);
  for (let i = 1; i < 1000; i++) {
    if (!used.has(`${prefix}_${i}`)) return `${prefix}_${i}`;
  }
  return `${prefix}_${Date.now()}`;
}

// ---- The dialog ---------------------------------------------------------------

export interface AddPortRequest {
  nodeId: string;
  /** Preselected from the node menu; the Inspector lets the person choose. */
  kind: AddPortKind | null;
}

interface AddPortDialogState {
  request: AddPortRequest | null;
  show: (request: AddPortRequest) => void;
  hide: () => void;
}

export const useAddPortDialog = create<AddPortDialogState>((set) => ({
  request: null,
  show: (request) => set({ request }),
  hide: () => set({ request: null }),
}));

// ---- What the code declares -------------------------------------------------------

type DeclaredPorts = Record<string, Partial<Record<AddPortKind, string[]>>>;

interface DeclaredPortsState {
  source: string | null;
  ports: DeclaredPorts;
  /** Read which ports the code writes, once per version of the source. */
  refresh: (source: string) => Promise<void>;
}

export const useDeclaredPorts = create<DeclaredPortsState>((set, get) => ({
  source: null,
  ports: {},
  refresh: async (source) => {
    if (get().source === source) return;
    set({ source });
    try {
      const resp = await fetch("/api/model/declared-ports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source }),
      });
      if (!resp.ok || get().source !== source) return;
      set({ ports: (await resp.json()) ?? {} });
    } catch {
      // Not offered until the next change: nothing is lost.
    }
  },
}));

/**
 * The kind a port shown in the Inspector is written under in the code, or
 * null when the code doesn't write it (one of the mechanism's own). An output
 * port of a control mechanism may be one of its control signals.
 */
export function declaredKind(ports: DeclaredPorts, varName: string, shownAs: "input" | "output", name: string): AddPortKind | null {
  const mine = ports[varName];
  if (!mine) return null;
  if (shownAs === "input") return mine.input?.includes(name) ? "input" : null;
  for (const kind of ["output", "control", "gating"] as const) {
    if (mine[kind]?.includes(name)) return kind;
  }
  return null;
}

// ---- Writing it ---------------------------------------------------------------

async function structuralChange(changes: Record<string, unknown>, done: string): Promise<string | null> {
  const { setStatus, clearStatus } = useStatusStore.getState();
  setStatus(`${done}…`);
  try {
    // One step in History: one Undo takes the whole change back.
    const edit = await editModel("/api/model/structural-change", { changes }, { step: done });
    return edit.ok ? null : edit.reason;
  } finally {
    clearStatus();
  }
}

/** Write the port. Returns null when done, or the reason it wasn't. */
export async function addPort(opts: {
  target: PortTarget;
  kind: AddPortKind;
  name: string;
  size: number | null;
}): Promise<string | null> {
  const word = PORT_KIND_LABELS[opts.kind].toLowerCase();
  const done = `Added ${word} ${opts.name} to ${opts.target.label}`;
  const err = await structuralChange(
    {
      action: "add_port",
      var_name: opts.target.varName,
      port_kind: opts.kind,
      name: opts.name,
      size: opts.kind === "input" ? opts.size : null,
      existing: existingPorts(opts.target, opts.kind).map((p) => ({ name: p.name, shape: p.shape })),
    },
    done,
  );
  if (!err) useNotificationStore.getState().addNotification("success", `${done}.`);
  return err;
}

/** Take a port the code writes out of it. */
export async function removePort(opts: { varName: string; label: string; kind: AddPortKind; name: string }): Promise<string | null> {
  const word = PORT_KIND_LABELS[opts.kind].toLowerCase();
  const done = `Removed ${word} ${opts.name} from ${opts.label}`;
  const err = await structuralChange(
    { action: "remove_port", var_name: opts.varName, port_kind: opts.kind, name: opts.name },
    done,
  );
  const notify = useNotificationStore.getState().addNotification;
  if (err) notify("error", `Couldn't remove ${opts.name}: ${err}`);
  else notify("success", `${done}.`);
  return err;
}
