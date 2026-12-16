/**
 * Choosing a condition (#770): which one, from the list the PsyNeuLink in use
 * has, then what it needs. The sentence below says what it will do before
 * anything is written. Conditions inside a condition use the same fields.
 */
import { useId, useState } from "react";
import { Button } from "@/components/common/Button";
import { arrowNote } from "@/utils/placeCondition";
import { useConditionCatalog } from "@/stores/conditionCatalogStore";
import {
  catalogEntry, partsText, sentence, sentenceNote, specCondition,
  type ArgValue, type Catalog, type CatalogEntry, type Condition, type ConditionSpec, type Schedule, type SpecValue,
} from "@/utils/schedule";

export type FormUse = "node" | "stop" | "ordering";

interface Draft {
  type: string;
  args: Record<string, SpecValue>;
}
type Any = Draft | { keep: number[]; code: string };

interface Choices {
  catalog: Catalog;
  use: FormUse;
  schedule: Schedule;
  /** The node it is for; null for a stopping rule. */
  owner: string | null;
  /** PsyNeuLink allows conditions in model time only outside nesting. */
  nested: boolean;
}

/** Two of PsyNeuLink's names for one thing, by how many nodes: BeforeNode, BeforeNodes. */
const SEVERAL: Record<string, string> = { BeforeNode: "BeforeNodes", AfterNode: "AfterNodes" };

function offered({ catalog, use, nested }: Choices, inside: boolean): CatalogEntry[] {
  return catalog.conditions.filter((c) =>
    use === "ordering"
      ? c.kind === "ordering" && c.node && !(c.type in SEVERAL)
      : c.kind === "condition" && (use === "stop" && !inside ? c.stop : c.node) && !(nested && c.group === "clock"));
}

function nodeChoices({ schedule, owner, use }: Choices) {
  return schedule.nodes
    .filter((n) => n.varName && !n.learning && !(use === "ordering" && n.name === owner))
    .map((n) => ({ value: n.varName!, label: n.name === owner ? `${n.name} (itself)` : n.name }));
}

function firstNode(c: Choices): string | undefined {
  const before = c.owner ? c.schedule.after[c.owner]?.[0] : c.schedule.order[c.schedule.order.length - 1]?.[0];
  const choices = nodeChoices(c);
  return choices.find((n) => n.label === before)?.value ?? choices.find((n) => !n.label.endsWith("(itself)"))?.value;
}

/** A condition of this type with everything filled in, keeping what `from` already says. */
function start(entry: CatalogEntry, c: Choices, from: Record<string, SpecValue> = {}): Draft {
  const node = firstNode(c);
  const simple = (): Draft => ({ type: "AtPass", args: { n: 0 } });
  const args: Record<string, SpecValue> = {};
  for (const a of entry.args) {
    if (a.kind === "other" || a.optional) continue;
    if (a.name in from) {
      args[a.name] = from[a.name];
      continue;
    }
    if (a.kind === "node") args[a.name] = firstOf(from.dependencies ?? from.nodes) ?? node ?? "";
    else if (a.kind === "nodes") args[a.name] = from.dependency ? [from.dependency] : node ? [node] : [];
    else if (a.kind === "count") args[a.name] = entry.start ?? 1;
    else if (a.kind === "comparator") args[a.name] = ">=";
    else if (a.kind === "parameter") args[a.name] = "value";
    else if (a.kind === "number") args[a.name] = 0.5;
    else if (a.kind === "condition") args[a.name] = simple();
    else if (a.kind === "conditions") args[a.name] = [simple(), node ? { type: "AfterNCalls", args: { dependency: node, n: 1 } } : simple()];
    else if (a.kind === "duration") args[a.name] = "1 ms";
  }
  if (typeof args.n === "number" && args.n < (entry.least ?? 1)) args.n = entry.start ?? 1;
  if (entry.type === "TimeInterval") args.repeat = "1 ms";
  return { type: entry.type, args };
}

const firstOf = (v: SpecValue | undefined) => (Array.isArray(v) ? v[0] : undefined);
const DURATION = /^\d+(\.\d+)?\s*(us|ms|s|min)$/;

/** What is missing or wrong, or null. */
function problem(d: Any, c: Choices): string | null {
  if ("keep" in d) return null;
  const entry = catalogEntry(c.catalog, d.type);
  for (const a of entry?.args ?? []) {
    const v = d.args[a.name];
    if (v === undefined) continue;
    if (a.kind === "node" && !v) return "Choose a node.";
    if (a.kind === "nodes" && (v as unknown[]).length === 0) return "Choose at least one node.";
    if (a.kind === "count" && typeof v !== "object" && !(Number.isInteger(v) && (v as number) >= (entry!.least ?? 1))) {
      return `Give a whole number, ${entry!.least ?? 1} or more.`;
    }
    if (a.kind === "number" && typeof v !== "object" && !Number.isFinite(v)) return "Give a number.";
    if (a.kind === "parameter" && !/^\w+$/.test(String(v))) return "Give the name of a parameter, such as value.";
    if (a.kind === "duration" && v && !DURATION.test(String(v))) return "Give a time with its unit, such as 5 ms.";
    if (a.kind === "condition" || a.kind === "conditions") {
      const all = (a.kind === "condition" ? [v] : v) as Any[];
      if (all.length === 0) return "Add a condition.";
      const why = all.map((x) => problem(x, c)).find(Boolean);
      if (why) return why;
    }
  }
  if (d.type === "TimeInterval" && !d.args.repeat && !d.args.start && !d.args.end) return "Give at least one time.";
  return null;
}

/** As the backend writes it: BeforeNodes of one node is BeforeNode. */
function asSpec(d: Any): ConditionSpec {
  if ("keep" in d) return { keep: d.keep };
  const args: Record<string, SpecValue> = {};
  for (const [k, v] of Object.entries(d.args)) {
    if (k === "condition") args[k] = asSpec(v as Any);
    else if (k === "conditions") args[k] = (v as unknown as Any[]).map(asSpec);
    else if (v !== "" && v !== undefined) args[k] = v;
  }
  const single = Object.entries(SEVERAL).find(([, several]) => several === d.type)?.[0];
  return { type: single && (args.nodes as unknown[]).length === 1 ? single : d.type, args };
}

/** The condition as the code has it, ready to change. A part PsyNeuView can't rewrite stays as it is. */
function draftOf(cond: Condition, catalog: Catalog, path: number[] = []): Any {
  const entry = catalogEntry(catalog, cond.type);
  if (cond.function !== undefined || !entry?.known) return { keep: path, code: cond.code };
  const args: Record<string, SpecValue> = {};
  const value = (v: ArgValue): SpecValue =>
    v && typeof v === "object" && "node" in v ? (v.varName ?? v.node) : Array.isArray(v) ? v.map(value) : (v as number | string);
  for (const [k, v] of Object.entries(cond.args)) {
    if (k === "condition") args[k] = draftOf(v as Condition, catalog, [...path, 0]) as unknown as SpecValue;
    else if (k === "conditions") {
      args[k] = (v as Condition[]).map((x, i) => draftOf(x, catalog, [...path, i])) as unknown as SpecValue;
    } else if (v !== null) args[k] = cond.names?.[k] && /^[A-Za-z_]\w*$/.test(cond.names[k]) ? { name: cond.names[k] } : value(v);
  }
  return { type: cond.type in SEVERAL ? SEVERAL[cond.type] : cond.type === "And" ? "All" : cond.type === "Or" ? "Any" : cond.type, args };
}

interface FormProps {
  schedule: Schedule;
  nested: boolean;
  use: FormUse;
  owner: string | null;
  /** The words before the sentence: "RESPONSE runs", "A trial ends". */
  lead: string;
  present?: Condition;
  saveLabel: string;
  fontPx: (n: number) => number;
  /** Null when it was made, else why not. */
  onSave: (spec: ConditionSpec) => Promise<string | null>;
  onCancel: () => void;
}

export function ConditionForm(props: FormProps) {
  const catalog = useConditionCatalog();
  if (!catalog) return <div style={{ color: "var(--pnv-text-hint)" }}>Getting the list of conditions…</div>;
  return <Form {...props} catalog={catalog} />;
}

function Form({ catalog, schedule, nested, use, owner, lead, present, saveLabel, fontPx: s, onSave, onCancel }: FormProps & { catalog: Catalog }) {
  const choices: Choices = { catalog, use, schedule, owner, nested };
  const [draft, setDraft] = useState<Any>(() => {
    if (present) return draftOf(present, catalog);
    return start(offered(choices, false)[0], choices);
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wrong = problem(draft, choices);
  const shown = specCondition(asSpec(draft), schedule, present);
  const note = sentenceNote(shown, catalog);
  const against = use === "ordering" && owner && !wrong ? arrowNote(schedule, owner, shown) : null;
  const save = async () => {
    if (wrong || busy) return;
    setBusy(true);
    setError(await onSave(asSpec(draft)));
    setBusy(false);
  };
  return (
    <form
      data-testid="condition-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onCancel();
        }
      }}
      style={{ display: "flex", flexDirection: "column", gap: 8, padding: 8, border: "1px solid var(--pnv-border)", borderRadius: 6, fontSize: s(12) }}
    >
      <Fields draft={draft} choices={choices} onChange={setDraft} inside={false} autoFocus fontPx={s} />
      <div data-testid="condition-form-sentence" aria-live="polite" style={{ color: wrong ? "var(--pnv-danger)" : "var(--pnv-text-body)" }}>
        {wrong ?? `${lead} ${partsText(sentence(shown, catalog, { owner: owner ?? undefined }))}.`}
        {!wrong && note && <div style={{ fontSize: s(11), color: "var(--pnv-text-hint)", marginTop: 2 }}>{note}</div>}
        {against && <div data-testid="condition-form-against" style={{ fontSize: s(11), color: "var(--pnv-text-hint)", marginTop: 2 }}>{against}</div>}
      </div>
      {error && <div role="alert" data-testid="condition-form-error" style={{ color: "var(--pnv-danger)" }}>{error}</div>}
      <div style={{ display: "flex", gap: 6 }}>
        <Button type="submit" kind="primary" size="tall" style={{ fontSize: s(11) }} disabled={!!wrong || busy} data-testid="condition-form-save">
          {busy ? "Writing…" : saveLabel}
        </Button>
        <Button type="button" kind="secondary" size="tall" style={{ fontSize: s(11) }} onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

const field = { font: "inherit", padding: "2px 4px", borderRadius: 4, border: "1px solid var(--pnv-border)", background: "var(--pnv-surface)", maxWidth: "100%" };
const ARG_LABELS: Record<string, string> = {
  dependency: "Node", node: "Node", dependencies: "Nodes", nodes: "Nodes", parameter: "Its", threshold: "Threshold",
  atol: "Give or take", indices: "Element", n: "Number", repeat: "Every", start: "From", end: "Until", t: "Time",
};
const COMPARATORS = [[">=", "at least"], [">", "more than"], ["<=", "at most"], ["<", "less than"], ["==", "equal to"], ["!=", "not equal to"]];

function Fields({ draft, choices, onChange, inside, autoFocus, fontPx: s }: {
  draft: Any; choices: Choices; onChange: (d: Any) => void; inside: boolean; autoFocus?: boolean; fontPx: (n: number) => number;
}) {
  const id = useId();
  const { catalog } = choices;
  const entries = offered(choices, inside);
  const groups = catalog.groups.map((g) => ({ ...g, entries: entries.filter((e) => e.group === g.id) })).filter((g) => g.entries.length);
  const kept = "keep" in draft;
  const entry = kept ? undefined : catalogEntry(catalog, draft.type);
  const set = (name: string, v: SpecValue | undefined) => {
    if (kept) return;
    const args = { ...draft.args };
    if (v === undefined) delete args[name];
    else args[name] = v;
    onChange({ ...draft, args });
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <select
        aria-label={inside ? "Condition inside" : "When"}
        data-testid="condition-type"
        autoFocus={autoFocus}
        value={kept ? "keep" : draft.type}
        onChange={(e) => {
          const next = catalogEntry(catalog, e.target.value);
          if (next) onChange(start(next, choices, kept ? {} : draft.args));
        }}
        style={field}
      >
        {kept && <option value="keep">As the code has it: {draft.code}</option>}
        {!kept && entry && !entries.includes(entry) && <option value={entry.type}>{entry.label} — {entry.type}</option>}
        {groups.map((g) => (
          <optgroup key={g.id} label={g.label}>
            {g.entries.map((e) => <option key={e.type} value={e.type}>{e.label} — {e.type}</option>)}
          </optgroup>
        ))}
      </select>
      {!kept && entry?.args.filter((a) => a.kind !== "other" && a.name !== "rtol").map((a) => {
        const v = draft.args[a.name];
        const fid = `${id}-${a.name}`;
        const label = ARG_LABELS[a.name] ?? a.name;
        if (a.kind === "conditions") {
          const list = (v ?? []) as unknown as Any[];
          return (
            <div key={a.name} style={{ display: "flex", flexDirection: "column", gap: 6, borderLeft: "2px solid var(--pnv-border-light)", paddingLeft: 8 }}>
              {list.map((child, i) => (
                <div key={i} style={{ display: "flex", gap: 6, alignItems: "flex-start" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <Fields draft={child} choices={choices} inside fontPx={s}
                      onChange={(d) => set(a.name, list.map((x, j) => (j === i ? d : x)) as unknown as SpecValue)} />
                  </div>
                  {list.length > 1 && (
                    <Button type="button" kind="small" size="line" aria-label={`Take out condition ${i + 1}`} data-tip="Take this one out"
                      onClick={() => set(a.name, list.filter((_, j) => j !== i) as unknown as SpecValue)}>×</Button>
                  )}
                </div>
              ))}
              <Button type="button" kind="small" size="tall" style={{ alignSelf: "flex-start", fontSize: s(11) }}
                onClick={() => set(a.name, [...list, { type: "AtPass", args: { n: 0 } }] as unknown as SpecValue)}>+ Another</Button>
            </div>
          );
        }
        if (a.kind === "condition") {
          return (
            <div key={a.name} style={{ borderLeft: "2px solid var(--pnv-border-light)", paddingLeft: 8 }}>
              <Fields draft={v as unknown as Any} choices={choices} inside fontPx={s} onChange={(d) => set(a.name, d as unknown as SpecValue)} />
            </div>
          );
        }
        if (a.kind === "nodes") {
          const chosen = (v ?? []) as string[];
          return (
            <fieldset key={a.name} data-testid="condition-nodes" style={{ border: "none", margin: 0, padding: 0, display: "flex", flexWrap: "wrap", gap: "2px 12px" }}>
              <legend style={{ padding: 0, color: "var(--pnv-text-secondary)" }}>{label}</legend>
              {nodeChoices(choices).map((n) => (
                <label key={n.value} style={{ display: "flex", gap: 4, alignItems: "center" }}>
                  <input type={a.single ? "radio" : "checkbox"} name={fid} checked={chosen.includes(n.value)}
                    onChange={(e) => set(a.name, a.single ? [n.value] : e.target.checked ? [...chosen, n.value] : chosen.filter((x) => x !== n.value))} />
                  {n.label}
                </label>
              ))}
            </fieldset>
          );
        }
        if (a.kind === "scale") {
          if (!entry.sentence?.includes("{time_scale}") && v === undefined) return null;
          return (
            <Row key={a.name} id={fid} label="Of each">
              <select id={fid} value={(v as string) ?? a.default} style={field}
                onChange={(e) => set(a.name, e.target.value === a.default ? undefined : e.target.value)}>
                {["TRIAL", "RUN", "LIFE"].map((x) => <option key={x} value={x}>{{ TRIAL: "trial", RUN: "run", LIFE: "(every run so far)" }[x]}</option>)}
                {v !== undefined && !["TRIAL", "RUN", "LIFE"].includes(v as string) && <option value={v as string}>{(v as string).toLowerCase()}</option>}
              </select>
            </Row>
          );
        }
        if (v && typeof v === "object" && !Array.isArray(v) && "name" in v) {
          return (
            <Row key={a.name} id={fid} label={label}>
              <code id={fid}>{v.name}</code>
              <Button type="button" kind="small" onClick={() => set(a.name, entry.start ?? 1)} data-tip="Give a number here instead of the code's name for it">Use a number</Button>
            </Row>
          );
        }
        if (a.kind === "node" || a.kind === "comparator") {
          return (
            <Row key={a.name} id={fid} label={a.kind === "node" ? label : "Is"}>
              <select id={fid} data-testid={`condition-${a.name}`} value={v as string} onChange={(e) => set(a.name, e.target.value)} style={field}>
                {a.kind === "node"
                  ? nodeChoices(choices).map((n) => <option key={n.value} value={n.value}>{n.label}</option>)
                  : COMPARATORS.map(([c, words]) => <option key={c} value={c}>{words}</option>)}
              </select>
            </Row>
          );
        }
        if (a.kind === "indices") {
          return (
            <Row key={a.name} id={fid} label={label}>
              <input id={fid} value={Array.isArray(v) ? v.join(", ") : v === undefined ? "" : String(v)} placeholder="all of it" style={{ ...field, width: 90 }}
                data-tip="Which element of the value, such as 0, 1. Needed when it holds more than one number."
                onChange={(e) => {
                  const nums = e.target.value.split(",").map((x) => x.trim()).filter(Boolean).map(Number);
                  set(a.name, nums.length && nums.every(Number.isInteger) ? nums : undefined);
                }} />
            </Row>
          );
        }
        const numeric = a.kind === "count" || a.kind === "number";
        return (
          <Row key={a.name} id={fid} label={label}>
            <input
              id={fid}
              data-testid={`condition-${a.name}`}
              type={numeric ? "number" : "text"}
              step={a.kind === "number" ? "any" : 1}
              min={a.kind === "count" ? (entry.least ?? 1) : undefined}
              value={v === undefined || Number.isNaN(v) ? "" : String(v)}
              placeholder={a.kind === "duration" ? "such as 5 ms" : undefined}
              onChange={(e) => set(a.name, numeric ? (e.target.value === "" ? (a.optional ? undefined : NaN) : Number(e.target.value)) : e.target.value || (a.optional ? undefined : ""))}
              style={{ ...field, width: 90 }}
            />
          </Row>
        );
      })}
    </div>
  );
}

function Row({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
      <label htmlFor={id} style={{ color: "var(--pnv-text-secondary)", minWidth: 70 }}>{label}</label>
      {children}
    </div>
  );
}

