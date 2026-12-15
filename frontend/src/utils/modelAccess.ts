/**
 * Whether the open model can be edited, and if not, why (#599).
 *
 * Several rules can make a model read only: where its file lives
 * (pnlSourceStore: a PsyNeuLink that PsyNeuView manages, or your own checkout
 * kept from edits), a protection line in the file, and the lock in its layout
 * file (editLockStore). The toolbar says one thing for all of them, "read
 * only"; the model card says which one it is and offers what helps. This is
 * the one place that puts the rules together, in the order the backend checks
 * them (docs/what-you-can-edit.md).
 */

import type { EditMode, EditRule } from "@/stores/editLockStore";
import { isManaged, isOwnCheckout, isProtected, type PnlSourceStatus } from "@/stores/pnlSourceStore";

/** Why a model is read only, the rule that comes first. */
export type ReadOnlyReason =
  /** The file of a PsyNeuLink that PsyNeuView installed. */
  | "managed"
  /** Your own PsyNeuLink checkout, kept from edits. */
  | "checkout"
  /** "# PsyNeuView: protected permanently" in the file: no unlock. */
  | "permanent"
  /** "# PsyNeuView: protected" in the file. */
  | "protected"
  /** The lock: File ▸ Lock this model. */
  | "lock";

export interface ModelAccess {
  /** Both rules have been asked for, and answered. */
  known: boolean;
  readOnly: boolean;
  reason: ReadOnlyReason | null;
  /** In a checkout kept from edits: the model's own rule, still there after edits are allowed. */
  ownRule: EditRule | null;
  /** The file is in your own PsyNeuLink checkout. */
  inCheckout: boolean;
  /** ...and may be edited: saving changes PsyNeuLink itself. */
  editingPsyNeuLink: boolean;
  /** The checkout's folder, if it is in one. */
  checkoutRoot: string | null;
  /** Where a managed PsyNeuLink came from. */
  managedFrom: "GitHub" | "PyPI" | null;
}

const RULE_REASON: Record<EditRule, ReadOnlyReason> = {
  protectedPermanently: "permanent",
  protected: "protected",
  lock: "lock",
};

export function modelAccess(
  lock: { mode: EditMode | null; rule: EditRule | null },
  pnl: PnlSourceStatus | null,
): ModelAccess {
  const ownRule = lock.mode === "viewOnly" ? (lock.rule ?? "lock") : null;
  const managed = isManaged(pnl);
  const inCheckout = isOwnCheckout(pnl);
  const reason: ReadOnlyReason | null = managed
    ? "managed"
    : isProtected(pnl)
      ? "checkout"
      : ownRule
        ? RULE_REASON[ownRule]
        : null;
  return {
    known: lock.mode !== null && pnl !== null,
    readOnly: reason !== null,
    reason,
    ownRule,
    inCheckout,
    editingPsyNeuLink: inCheckout && reason === null && lock.mode !== null,
    checkoutRoot: inCheckout ? (pnl?.root ?? null) : null,
    managedFrom: managed ? (pnl?.kind === "github" ? "GitHub" : "PyPI") : null,
  };
}
