/**
 * A schedule's sentence on screen (#770): words, node names that select the
 * node on the graph, and numbers that can be changed where they stand.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useModelStore } from "@/stores/modelStore";
import { graphNodeFor, type Part } from "@/utils/schedule";

/** A node's name. Drawn on the graph, it is a button that selects it there. */
export function NodeName({ name, varName, strong = false }: { name: string; varName: string | null; strong?: boolean }) {
  // Re-read when the graph changes: a folded composition's nodes aren't drawn.
  const nodes = useModelStore((s) => s.nodes);
  const id = useMemo(() => graphNodeFor(nodes, name, varName)?.id, [nodes, name, varName]);
  const weight = strong ? 600 : undefined;
  if (!id) return <span style={{ fontWeight: weight }}>{name}</span>;
  return (
    <button
      type="button"
      data-testid="schedule-node-name"
      data-tip={`Select ${name} on the graph`}
      onClick={() => useModelStore.getState().setSelectedNodeId(id)}
      style={{
        border: "none", background: "none", padding: 0, font: "inherit", fontWeight: weight, textAlign: "left",
        color: strong ? "inherit" : "var(--pnv-primary-text-on-tint)", cursor: "pointer",
        textDecoration: "underline dotted", textUnderlineOffset: 2,
      }}
    >
      {name}
    </button>
  );
}

/** False: it wasn't made, so the field shows the model's number again. */
export type OnNumber = (arg: string, value: number) => Promise<boolean>;

interface WordsProps {
  parts: Part[];
  /** Change a number where it stands; without it, numbers are plain text. */
  onNumber?: OnNumber;
  fontPx: number;
}

export function ScheduleWords({ parts, onNumber, fontPx }: WordsProps) {
  return (
    <>
      {parts.map((p, i) =>
        p.kind === "node" ? (
          <NodeName key={i} name={p.text} varName={p.varName} />
        ) : p.kind === "number" && p.name ? (
          // The code gives it by name: a number typed here would lose the name.
          <span key={i} data-tip={`The code gives this number as ${p.name}`}>
            {p.text} <code style={{ fontSize: "0.9em", color: "var(--pnv-text-secondary)" }}>({p.name})</code>
          </span>
        ) : p.kind === "number" && onNumber ? (
          <NumberField key={i} value={p.value} least={p.least} fontPx={fontPx} onCommit={(n) => onNumber(p.arg, n)} />
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

function NumberField({ value, least, fontPx, onCommit }: { value: number; least: number; fontPx: number; onCommit: (n: number) => Promise<boolean> }) {
  const [typed, setTyped] = useState(String(value));
  // Enter and then leaving the field are one change.
  const sent = useRef(value);
  useEffect(() => {
    sent.current = value;
    setTyped(String(value));
  }, [value]);
  const n = Number(typed);
  const bad = typed.trim() === "" || !Number.isInteger(n) || n < least;
  const commit = () => {
    if (bad) setTyped(String(value));
    else if (n !== sent.current) {
      sent.current = n;
      void onCommit(n).then((made) => {
        if (made) return;
        sent.current = value;
        setTyped(String(value));
      });
    }
  };
  return (
    <input
      type="number"
      aria-label="How many"
      data-testid="schedule-number"
      min={least}
      value={typed}
      onChange={(e) => setTyped(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setTyped(String(value));
      }}
      data-tip={bad ? `A whole number, ${least} or more` : undefined}
      style={{
        width: `calc(${Math.max(2, typed.length)}ch + 26px)`, font: "inherit", fontSize: fontPx, padding: "0 4px", textAlign: "center",
        border: `1px solid ${bad ? "var(--pnv-danger)" : "var(--pnv-border)"}`, borderRadius: 4, background: "var(--pnv-surface)",
      }}
    />
  );
}
