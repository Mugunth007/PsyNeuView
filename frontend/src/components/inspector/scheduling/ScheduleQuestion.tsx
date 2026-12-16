/**
 * The questions asked before a condition is written (#770, picture 4): "RESPONSE
 * already has a condition", "These orders contradict each other", "RESPONSE
 * could never run". One dialog, from scheduleQuestionStore.
 */
import { useState } from "react";
import { Button } from "@/components/common/Button";
import { DialogHeader } from "@/components/common/dialog/DialogHeader";
import { useDismiss } from "@/components/common/dialog/useDismiss";
import { Z_DIALOG } from "@/constants/zLayers";
import { useScheduleQuestion, type Question } from "@/stores/scheduleQuestionStore";
import { Card, faint, Says } from "./parts";

const px = (n: number) => n;

export function ScheduleQuestion() {
  const question = useScheduleQuestion((s) => s.question);
  return question ? <Asked key={question.title} question={question} /> : null;
}

function Asked({ question: q }: { question: Question }) {
  const answer = useScheduleQuestion((s) => s.answer);
  const [chosen, setChosen] = useState(q.choices[0].id);
  useDismiss(true, () => answer(null));
  const choice = q.choices.find((c) => c.id === chosen)!;
  return (
    <div
      onClick={() => answer(null)}
      style={{ position: "fixed", inset: 0, zIndex: Z_DIALOG, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--pnv-scrim)" }}
    >
      <div
        role="dialog" aria-modal="true" aria-labelledby="schedule-question-title" data-testid="schedule-question"
        onClick={(e) => e.stopPropagation()}
        style={{ width: "min(460px, 94%)", maxHeight: "86%", display: "flex", flexDirection: "column", overflow: "hidden", background: "var(--pnv-surface)", borderRadius: 8, boxShadow: "var(--pnv-shadow-dialog)" }}
      >
        <DialogHeader title={q.title} titleId="schedule-question-title" onClose={() => answer(null)} />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!choice.blocked) answer(chosen);
          }}
          style={{ display: "flex", flexDirection: "column", minHeight: 0 }}
        >
          <div style={{ padding: "12px 20px", overflow: "auto", fontSize: "var(--pnv-fs-13)", display: "flex", flexDirection: "column", gap: 8 }}>
            <div>
              {q.cards.map((c, i) => (
                <div key={i}>
                  <div style={faint(px)}>{c.label}</div>
                  <Card fontPx={px} testId={`schedule-question-${c.label.toLowerCase()}`}>
                    {c.owner} runs <Says condition={c.condition} owner={c.owner} fontPx={px} plain />
                  </Card>
                </div>
              ))}
            </div>
            {q.text && <div>{q.text}</div>}
            {q.choices.length > 1 && (
              <fieldset style={{ border: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                <legend style={{ padding: 0, marginBottom: 4, fontWeight: 600 }}>{q.lead}</legend>
                {q.choices.map((c) => (
                  <label key={c.id} style={{ display: "flex", gap: 8, alignItems: "baseline", cursor: c.blocked ? "default" : "pointer", color: c.blocked ? "var(--pnv-text-hint)" : undefined }}>
                    <input
                      type="radio" name="schedule-question" value={c.id} checked={chosen === c.id} disabled={!!c.blocked}
                      onChange={() => setChosen(c.id)} data-testid={`schedule-choice-${c.id}`}
                    />
                    <span>
                      {c.words} {c.code && <code style={{ color: "var(--pnv-text-secondary)", fontSize: "var(--pnv-fs-11)" }}>{c.code}</code>}
                      {c.blocked && <span style={{ display: "block", ...faint(px) }}>{c.blocked}</span>}
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
            {choice.warning && (
              <div role="alert" data-testid="schedule-question-warning" style={{ color: "var(--pnv-warning-text-on-tint)", background: "var(--pnv-warning-tint)", border: "1px solid var(--pnv-warning-border)", borderRadius: 4, padding: "6px 8px" }}>
                {choice.warning}
              </div>
            )}
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "10px 20px 14px" }}>
            <Button type="button" kind="secondary" size="compact" onClick={() => answer(null)}>Cancel</Button>
            <Button type="submit" kind="primary" size="compact" isDefault data-testid="schedule-question-go">
              {choice.warning ? `${q.action} anyway` : q.action}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
