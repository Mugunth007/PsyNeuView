/**
 * "Editing PsyNeuLink", beside the model's name (#599): the open file is in
 * your own PsyNeuLink checkout and can be edited, so saving it changes
 * PsyNeuLink itself. Always on the bar, since that is not what Save does to
 * any other model. A press opens the model card, which says which checkout
 * and can turn off edits to it. With Show tags beside the model name on, the
 * checkout's tag says this instead.
 */

import { useModelAccess } from "@/hooks/useModelAccess";
import { abbreviateHome } from "@/utils/modelTitle";
import { mark, useBadgesCompact } from "./badgeChip";

export function EditingPsyNeuLinkMark({ cardOpen, onToggleCard }: { cardOpen: boolean; onToggleCard: () => void }) {
  const access = useModelAccess();
  const compact = useBadgesCompact();
  if (!access.editingPsyNeuLink) return null;
  const where = access.checkoutRoot ? ` at ${abbreviateHome(access.checkoutRoot)}` : "";
  return (
    <button
      type="button"
      data-testid="editing-psyneulink-mark"
      data-opens-model-card
      aria-haspopup="dialog"
      aria-expanded={cardOpen}
      onClick={onToggleCard}
      {...mark(
        compact,
        "Editing PsyNeuLink",
        undefined,
        "var(--pnv-primary-deep)",
        `This file is in your PsyNeuLink checkout${where}: saving changes PsyNeuLink itself. Click for details.`,
      )}
    />
  );
}
