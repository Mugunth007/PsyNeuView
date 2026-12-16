/** The pieces the Inspector's Scheduling sections share (#770). */
import type { CSSProperties, ReactNode } from "react";
import { Button } from "@/components/common/Button";
import { useModelStore } from "@/stores/modelStore";
import { useConditionCatalog } from "@/stores/conditionCatalogStore";
import { catalogEntry, lines, partsText, sentence, sentenceNote, type Condition, type Schedule } from "@/utils/schedule";
import { notHeld } from "@/utils/scheduleChecks";
import { showInCode } from "@/utils/scheduleEdits";
import { ScheduleWords, type OnNumber } from "./ScheduleWords";

export type Px = (n: number) => number;

export function Heading({ children, fontPx, id }: { children: ReactNode; fontPx: Px; id?: string }) {
  return (
    <h3 id={id} style={{ margin: "12px 0 4px", fontSize: fontPx(11), fontWeight: 600, color: "var(--pnv-text-faint)" }}>{children}</h3>
  );
}

export const faint = (fontPx: Px): CSSProperties => ({ fontSize: fontPx(11), color: "var(--pnv-text-hint)" });

/** The blue-tinted box a condition sits in. */
export function Card({ children, testId, warning = false, fontPx }: { children: ReactNode; testId?: string; warning?: boolean; fontPx: Px }) {
  return (
    <div
      data-testid={testId}
      style={{
        padding: "6px 8px", marginBottom: 6, borderRadius: 6, fontSize: fontPx(12), color: "var(--pnv-text-body)", lineHeight: 1.5,
        background: warning ? "var(--pnv-warning-tint)" : "var(--pnv-primary-tint)",
        border: `1px solid ${warning ? "var(--pnv-warning-border)" : "var(--pnv-primary-tint-border)"}`,
      }}
    >
      {children}
    </div>
  );
}

interface SaysProps {
  condition: Condition;
  owner?: string;
  onNumber?: OnNumber;
  fontPx: Px;
  /** Words only: no names that select a node (in a dialog). */
  plain?: boolean;
}

/** A condition in words. One that joins others is a list, a line each. */
export function Says({ condition, owner, onNumber, fontPx, plain = false }: SaysProps) {
  const catalog = useConditionCatalog();
  const { how, parts } = lines(condition);
  if (catalog && how) {
    return (
      <>
        when <strong>{how === "All" ? "all" : "any"}</strong> of these {how === "All" ? "are" : "is"} true:
        <ul style={{ margin: "2px 0 0", paddingLeft: 18 }}>
          {parts.map((c, i) => <li key={i}><Says condition={c} owner={owner} fontPx={fontPx} plain={plain} /></li>)}
        </ul>
      </>
    );
  }
  const words = sentence(condition, catalog, { owner, withNumber: !!onNumber });
  return plain ? <>{partsText(words)}</> : <ScheduleWords parts={words} onNumber={onNumber} fontPx={fontPx(12)} />;
}

/** What the sentence leaves unclear, and PsyNeuLink's own way of writing it. */
export function Beneath({ condition, fontPx }: { condition: Condition; fontPx: Px }) {
  const catalog = useConditionCatalog();
  const known = catalogEntry(catalog, condition.type)?.known;
  const note = sentenceNote(condition, catalog);
  return (
    <>
      {known && note && <div style={faint(fontPx)}>{note}</div>}
      <code data-testid="schedule-code" style={{ display: "block", fontSize: fontPx(11), color: "var(--pnv-text-secondary)", overflowWrap: "anywhere" }}>{condition.code}</code>
    </>
  );
}

/** Something about the schedule the user should know: never a change made for them. */
export function Warning({ children, testId, fontPx }: { children: ReactNode; testId?: string; fontPx: Px }) {
  return (
    <div data-testid={testId} style={{ fontSize: fontPx(11), color: "var(--pnv-warning-text-on-tint)", background: "var(--pnv-warning-tint)", border: "1px solid var(--pnv-warning-border)", borderRadius: 4, padding: "3px 6px", margin: "3px 0" }}>
      {children}
    </div>
  );
}

/** "Show in code", while the code in the editor is what the schedule was read from. */
export function ShowInCode({ line, label }: { line: number | null; label: string }) {
  const current = useModelStore((s) => s.lastGoodSource === s.source);
  if (line === null) return null;
  return (
    <Button
      kind="small" size="line" disabled={!current} aria-label={`Show in code: ${label}`}
      data-tip={current ? `Line ${line}` : "The code has changed since this was read"}
      data-testid="schedule-show-in-code"
      onClick={() => showInCode(line)}
    >
      Show in code
    </Button>
  );
}

/** A condition naming a node its composition doesn't hold. */
export function NotHeld({ schedule, condition, fontPx }: { schedule: Schedule; condition: Condition; fontPx: Px }) {
  const missing = notHeld(schedule, condition);
  if (missing.length === 0) return null;
  return <Warning testId="condition-not-held" fontPx={fontPx}>It names {missing.join(" and ")}, which {missing.length === 1 ? "isn't" : "aren't"} in {schedule.name}.</Warning>;
}
