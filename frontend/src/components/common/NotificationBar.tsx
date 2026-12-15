/**
 * Notification bar — displays errors, warnings, and info messages
 * as floating toast notifications that don't push content down.
 * Positioned at top-right so they don't interfere with toolbar clicks.
 *
 * A toast is a notice, not a dialog (#1289): each has the shared × and no
 * Escape — it never takes the key from whatever dialog or menu is open, and
 * it asks nothing, so there is nothing to cancel.
 *
 * A notice may carry one action, drawn as a link beside its text so the
 * notice keeps its one-line height: Redo on an undo notice (#1377). A notice
 * given a `key` is replaced in place (notificationStore), so a burst of undos
 * is one notice whose text changes, not a column of them.
 *
 * Notices never move the graph and never cover a node (#533): the stack
 * takes no room, sits at the top right over the toolbar, and when a long or
 * stacked notice would reach over a node it moves to the first corner of the
 * window where it covers none (utils/noticePlacement.ts). Over a modal dialog
 * they are drawn on top of it (#767), and it is the dialog they keep clear of:
 * the graph is dimmed behind it.
 */

import { Button } from "@/components/common/Button";
import { DialogCloseButton } from "@/components/common/dialog/DialogHeader";
import { Z_NOTICE } from "@/constants/zLayers";
import { useNotificationStore, type NotificationType } from "@/stores/notificationStore";
import { useLayoutEffect, useRef, useState } from "react";
import { NOTICE_INSET, pickNoticeCorner, type NoticeCorner } from "@/utils/noticePlacement";
import type { Box } from "@/utils/canvasFreeSpace";

/** The graph's nodes on screen, cut to the part of the canvas showing. */
function visibleNodeBoxes(): Box[] {
  const canvas = document.querySelector('[data-testid="graph-canvas-viewport"]');
  if (!canvas) return [];
  const c = canvas.getBoundingClientRect();
  const out: Box[] = [];
  for (const n of canvas.querySelectorAll(".react-flow__node")) {
    const r = n.getBoundingClientRect();
    const b = { x0: Math.max(r.left, c.left), y0: Math.max(r.top, c.top), x1: Math.min(r.right, c.right), y1: Math.min(r.bottom, c.bottom) };
    if (b.x1 > b.x0 && b.y1 > b.y0) out.push(b);
  }
  return out;
}

/** The modal dialogs open now, the part that isn't scrim. */
function openDialogBoxes(): Box[] {
  return Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]'))
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0)
    .map((r) => ({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom }));
}

/** What a notice keeps clear of now. */
function boxesToKeepClear(): Box[] {
  const dialogs = openDialogBoxes();
  return dialogs.length ? dialogs : [...visibleNodeBoxes(), ...titleAreaBoxes()];
}

/** The model's name in the toolbar, and what stands beside it (#599). */
function titleAreaBoxes(): Box[] {
  return Array.from(document.querySelectorAll('[data-testid="model-name"] button'))
    .filter((el) => !el.closest('[role="dialog"]'))
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0)
    .map((r) => ({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom }));
}

/**
 * The corner the stack goes in: re-checked when the notices change and, while
 * any show, a few times a second (the graph can move under them).
 */
function useNoticeCorner(ref: React.RefObject<HTMLDivElement | null>, count: number): NoticeCorner {
  const [corner, setCorner] = useState<NoticeCorner>("top-right");
  useLayoutEffect(() => {
    if (count === 0) {
      setCorner("top-right");
      return;
    }
    const check = () => {
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      setCorner(pickNoticeCorner(r.width, r.height, window.innerWidth, window.innerHeight, boxesToKeepClear()));
    };
    check();
    const id = setInterval(check, 300);
    return () => clearInterval(id);
  }, [ref, count]);
  return corner;
}

const STYLES: Record<NotificationType, { bg: string; border: string; color: string; icon: string }> = {
  error: { bg: "var(--pnv-danger-tint)", border: "var(--pnv-danger-border)", color: "var(--pnv-danger)", icon: "✕" },
  warning: { bg: "var(--pnv-warning-tint)", border: "var(--pnv-warning-border)", color: "var(--pnv-warning)", icon: "⚠" },
  info: { bg: "var(--pnv-primary-tint)", border: "var(--pnv-primary-tint-border)", color: "var(--pnv-primary-deep)", icon: "ℹ" },
  success: { bg: "var(--pnv-success-tint)", border: "var(--pnv-success-border)", color: "var(--pnv-success)", icon: "✓" },
};

export function NotificationBar() {
  const notifications = useNotificationStore((s) => s.notifications);
  const dismiss = useNotificationStore((s) => s.dismissNotification);
  const stackRef = useRef<HTMLDivElement>(null);
  const corner = useNoticeCorner(stackRef, notifications.length);

  // The stack is always in the page, empty when there is nothing to say, so
  // screen readers are already listening when a message arrives: a live
  // region added along with its first message is often not read out.
  return (
    <div
      ref={stackRef}
      aria-live="polite"
      data-testid="notification-stack"
      data-corner={corner}
      style={{
        position: "fixed",
        ...(corner.startsWith("top") ? { top: NOTICE_INSET.top } : { bottom: NOTICE_INSET.bottom }),
        ...(corner.endsWith("right") ? { right: NOTICE_INSET.side } : { left: NOTICE_INSET.side }),
        zIndex: Z_NOTICE,
        display: "flex",
        flexDirection: "column",
        gap: 4,
        maxWidth: 400,
        pointerEvents: "auto",
      }}
    >
      {notifications.map((notif) => {
        const style = STYLES[notif.type];
        return (
          <div
            key={notif.id}
            data-testid="notification"
            data-notification-type={notif.type}
            // An error interrupts; the others wait their turn.
            role={notif.type === "error" ? "alert" : "status"}
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: 8,
              padding: "6px 14px",
              background: style.bg,
              border: `1px solid ${style.border}`,
              borderRadius: 6,
              color: style.color,
              fontSize: "var(--pnv-fs-12)",
              boxShadow: "var(--pnv-shadow-float)",
              animation: "notifSlideIn 0.2s ease-out",
            }}
          >
            <span style={{ fontWeight: 600, flexShrink: 0 }}>{style.icon}</span>
            {/* minWidth:0 lets this flex item shrink below its content's
                intrinsic width, and overflowWrap breaks long unbroken tokens
                (e.g. file paths in error messages) so the text wraps instead
                of shoving the × dismiss button off-screen (#302). */}
            <span
              data-testid="notification-message"
              data-notification-key={notif.key}
              style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}
            >
              {notif.message}
            </span>
            {notif.action && (
              <Button
                kind="link"
                data-testid={notif.action.testId ?? "notification-action"}
                data-tip={notif.action.title}
                onClick={notif.action.onClick}
                style={{ flexShrink: 0, fontWeight: 600 }}
              >
                {notif.action.label}
              </Button>
            )}
            <DialogCloseButton
              onClick={() => dismiss(notif.id)}
              label="Dismiss"
              title="Dismiss"
              color={style.color}
              inline
              opacity={0.7}
              testId="notification-dismiss"
            />
          </div>
        );
      })}
      <style>{`
        @keyframes notifSlideIn {
          from { opacity: 0; transform: translateX(20px); }
          to { opacity: 1; transform: translateX(0); }
        }
      `}</style>
    </div>
  );
}
