/**
 * The toolbar as a menu bar: PsyNeuView ▾ · File ▾ · Edit ▾ · View ▾ … Help ▾ (#712),
 * and Tutorials ▾ after View when Settings shows it (#772).
 *
 * What makes it behave like an app's menu bar, shared by its menus:
 *
 *  - a click on a menu's button opens it, and a second click closes it;
 *  - while one menu is open, hovering another's button opens that one instead
 *    (menuBarStore keeps which one is open, so there is only ever one);
 *  - the arrow keys: Down opens a menu from its button and moves down its
 *    rows, Up moves up, Right opens a row's submenu (or moves to the next
 *    menu along the bar), Left closes a submenu (or moves to the previous
 *    menu); Home and End go to the first and last row;
 *  - Escape closes the innermost open thing, a submenu before its menu, via
 *    the shared useDismiss stack (docs/dialog-inventory.md);
 *  - a click elsewhere closes the menu, except on the walkthrough bar, whose
 *    Next and Replay a walkthrough uses while a menu stays open (#1310).
 *
 * Rows (MenuItem) show their key on the right, read from the same resolved
 * shortcuts the keys fire from, so a rebinding in Settings shows at once. A
 * row that can't be used right now stays focusable and says why in its
 * tooltip (aria-disabled, not disabled), as the Layout menu's rows did.
 *
 * Submenus (Open ▸, Open Recent ▸, Import ▸, Layouts ▸, Tutorials ▸) fly out to
 * the right of their row, or to the left in Help ▾, at the window's right edge. They open on hover, a click, or Right; hovering another row
 * of the same menu closes them after a short pause, so the pointer can cross
 * a row on its way into the submenu.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";

import { Z_MENU } from "@/constants/zLayers";
import { menuRowColours } from "@/components/common/toolbarStyles";
import { useDismiss } from "@/components/common/dialog/useDismiss";
import { neighbourMenu, useMenuBarStore, type MenuBarId } from "@/stores/menuBarStore";

/** A menu's box, under its button. */
export const MENU_PANEL_STYLE: CSSProperties = {
  background: "var(--pnv-surface)",
  border: "1px solid var(--pnv-border)",
  borderRadius: 6,
  boxShadow: "var(--pnv-shadow-popover)",
  padding: 4,
  zIndex: Z_MENU,
};

/** A row of a toolbar menu: the size the Layout menu's rows always had. */
export function menuRowStyle(active: boolean): CSSProperties {
  return {
    width: "100%",
    fontSize: "var(--pnv-fs-12)",
    textAlign: "left",
    padding: "5px 8px",
    // The 24 px target floor (docs/ui-interaction-conventions.md).
    minHeight: 24,
    border: "none",
    borderRadius: 4,
    ...menuRowColours(active),
    cursor: "pointer",
  };
}

/** The pause before hovering another row closes an open submenu. */
export const SUBMENU_CLOSE_MS = 250;

/** Menus asked to put the focus on their first row once they open (keyboard). */
const focusFirstOnOpen = new Set<MenuBarId>();

/** The rows of `panel` itself, not those of a submenu inside it. */
function rowsOf(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>("button, [role^='menuitem']")).filter(
    (el) =>
      el.closest('[role="menu"]') === panel &&
      !(el as HTMLButtonElement).disabled &&
      el.getClientRects().length > 0,
  );
}

function focusRow(panel: HTMLElement | null, which: number | "last") {
  if (!panel) return;
  const rows = rowsOf(panel);
  if (rows.length === 0) return;
  const i = which === "last" ? rows.length - 1 : Math.min(which, rows.length - 1);
  rows[i].focus();
}

/** The menu panel (role="menu") directly inside `root`, if open. */
function panelIn(root: HTMLElement | null): HTMLElement | null {
  return root?.querySelector<HTMLElement>(':scope [role="menu"]') ?? null;
}

/** Open the menu `step` places along the bar, focusing its first row, or just its button. */
function moveAlongBar(from: MenuBarId, step: 1 | -1, openIt: boolean) {
  // A menu that isn't on the bar (Tutorials, unless Settings shows it) is passed over.
  let next = neighbourMenu(from, step);
  let trigger = document.querySelector<HTMLElement>(`[data-menubar="${next}"]`);
  while (!trigger && next !== from) {
    next = neighbourMenu(next, step);
    trigger = document.querySelector<HTMLElement>(`[data-menubar="${next}"]`);
  }
  if (openIt) {
    focusFirstOnOpen.add(next);
    useMenuBarStore.getState().setOpen(next);
  }
  trigger?.focus();
}

/**
 * One menu of the bar: whether it is open, and the props for its button and
 * its box. `onOpen` runs whenever it opens, by click, hover or key (the File
 * menu refreshes its catalogs then).
 */
export function useMenuBarMenu(id: MenuBarId, onOpen?: () => void) {
  const open = useMenuBarStore((s) => s.open === id);
  const ref = useRef<HTMLDivElement | null>(null);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  const setOpen = useCallback(
    (next: boolean) => {
      const store = useMenuBarStore.getState();
      if (next) {
        if (store.open !== id) onOpenRef.current?.();
        store.setOpen(id);
      } else {
        store.close(id);
      }
    },
    [id],
  );
  const close = useCallback(() => useMenuBarStore.getState().close(id), [id]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      // A walkthrough explaining the menu uses the bar's own buttons (Next,
      // Replay) while the menu is open; those are not "elsewhere" (#1310).
      if (target.closest?.('[data-testid="tour-bar"]')) return;
      if (ref.current && !ref.current.contains(target)) close();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, close]);
  useDismiss(open, close);

  // Opened from the keyboard: the focus goes to the first row.
  useEffect(() => {
    if (!open || !focusFirstOnOpen.has(id)) return;
    focusFirstOnOpen.delete(id);
    const frame = requestAnimationFrame(() => focusRow(panelIn(ref.current), 0));
    return () => cancelAnimationFrame(frame);
  }, [open, id]);

  const triggerProps = {
    "data-menubar": id,
    "aria-haspopup": "menu" as const,
    "aria-expanded": open,
    onClick: (e: ReactMouseEvent<HTMLButtonElement>) => {
      // detail 0: pressed with Enter or Space, so the rows get the focus.
      if (!open && e.detail === 0) focusFirstOnOpen.add(id);
      setOpen(!open);
    },
    onMouseEnter: () => {
      const current = useMenuBarStore.getState().open;
      if (current !== null && current !== id) setOpen(true);
    },
    onKeyDown: (e: ReactKeyboardEvent<HTMLButtonElement>) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (open) focusRow(panelIn(ref.current), 0);
        else {
          focusFirstOnOpen.add(id);
          setOpen(true);
        }
      } else if (e.key === "ArrowUp" && open) {
        e.preventDefault();
        focusRow(panelIn(ref.current), "last");
      } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        moveAlongBar(id, e.key === "ArrowRight" ? 1 : -1, open);
      }
    },
  };

  /** For the menu's box: the arrow keys among its rows and along the bar. */
  const onMenuKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => menuKeyDown(e, id);

  return { open, setOpen, close, ref, triggerProps, onMenuKeyDown };
}

/**
 * The arrow keys inside a menu's box or a submenu's (the innermost handles
 * them). A submenu's box carries data-submenu, and Left closes it.
 */
function menuKeyDown(e: ReactKeyboardEvent<HTMLElement>, id: MenuBarId) {
  const panel = e.currentTarget;
  const active = document.activeElement as HTMLElement | null;
  // Typing in a field inside a menu (none today) keeps its own keys.
  if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return;
  const rows = rowsOf(panel);
  const at = active ? rows.indexOf(active) : -1;
  const isSubmenu = panel.hasAttribute("data-submenu");
  switch (e.key) {
    case "ArrowDown":
      e.preventDefault();
      e.stopPropagation();
      rows[(at + 1) % rows.length]?.focus();
      break;
    case "ArrowUp":
      e.preventDefault();
      e.stopPropagation();
      rows[(at - 1 + rows.length) % rows.length]?.focus();
      break;
    case "Home":
      e.preventDefault();
      e.stopPropagation();
      rows[0]?.focus();
      break;
    case "End":
      e.preventDefault();
      e.stopPropagation();
      rows[rows.length - 1]?.focus();
      break;
    case "ArrowRight":
      e.preventDefault();
      e.stopPropagation();
      if (active && at >= 0 && active.getAttribute("aria-haspopup") === "menu") {
        active.dataset.focusSubmenu = "true";
        active.click();
      } else {
        moveAlongBar(id, 1, true);
      }
      break;
    case "ArrowLeft":
      e.preventDefault();
      e.stopPropagation();
      if (isSubmenu) {
        const trigger = panel.parentElement?.querySelector<HTMLElement>(':scope > [aria-haspopup="menu"]');
        trigger?.focus();
        panel.dispatchEvent(new CustomEvent("pnv-submenu-close", { bubbles: false }));
      } else {
        moveAlongBar(id, -1, true);
      }
      break;
  }
}

// --- Rows ------------------------------------------------------------------

interface SubmenuScopeValue {
  /** Every row keeps a column at its left for a tick, so the labels line up. */
  gutter: boolean;
  active: string | null;
  open: (id: string) => void;
  close: () => void;
  hoverRow: () => void;
}

const SubmenuScopeContext = createContext<SubmenuScopeValue | null>(null);

/**
 * Which submenu of one menu is open: at most one. Wrap a menu's rows in it.
 * `gutter` for a menu with rows that tick (View's panels): every row then
 * keeps the tick's column, so the labels line up. `start` is the submenu the
 * menu opens with, if any.
 */
export function SubmenuScope({ children, gutter = false, start = null }: { children: ReactNode; gutter?: boolean; start?: string | null }) {
  const [active, setActive] = useState<string | null>(start);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => cancel, []);
  const value = useMemo<SubmenuScopeValue>(
    () => ({
      gutter,
      active,
      open: (id) => {
        cancel();
        setActive(id);
      },
      close: () => {
        cancel();
        setActive(null);
      },
      hoverRow: () => {
        if (timer.current) return;
        timer.current = setTimeout(() => {
          timer.current = null;
          setActive(null);
        }, SUBMENU_CLOSE_MS);
      },
    }),
    [active, gutter],
  );
  return <SubmenuScopeContext.Provider value={value}>{children}</SubmenuScopeContext.Provider>;
}

/** A thin line between groups of rows. */
export function MenuSeparator() {
  return <span role="separator" style={{ display: "block", height: 1, background: "var(--pnv-border-faint)", margin: "4px 4px" }} />;
}

/** The tick's column at the left of a row: a ✓, or the room for one. */
function Tick({ on }: { on: boolean }) {
  return (
    <span aria-hidden="true" style={{ width: 12, display: "inline-block", color: "var(--pnv-primary)" }}>
      {on ? "✓" : ""}
    </span>
  );
}

/** The faint key on the right of a row. */
function KeyHint({ keys }: { keys?: string }) {
  if (!keys) return null;
  return (
    <span className="pnv-menu-keys" style={{ fontSize: "var(--pnv-fs-11)", color: "var(--pnv-text-faint)", whiteSpace: "nowrap" }}>
      {keys}
    </span>
  );
}

export interface MenuItemProps {
  label: ReactNode;
  onSelect: () => void;
  testId?: string;
  /** The tooltip; a disabled row's reason replaces it. */
  tip?: string;
  /** This platform's key for it, as bound. */
  keys?: string;
  /** A row that ticks on and off: true or false; undefined for an action. */
  checked?: boolean;
  /** Why the row can't be used now; the row stays focusable and says so. */
  disabledReason?: string | null;
  /**
   * Looks unavailable (aria-disabled) but still answers a click, which says
   * why nothing changed: View's last visible panel (#213).
   */
  explainOnClick?: boolean;
  /** Coloured like the Open menu's action rows (New Model…). */
  tone?: "primary" | "developer";
  style?: CSSProperties;
}

/** One row of a toolbar menu: its label, a tick if it has one, and its key. */
export function MenuItem({ label, onSelect, testId, tip, keys, checked, disabledReason, explainOnClick, tone, style }: MenuItemProps) {
  const scope = useContext(SubmenuScopeContext);
  const disabled = !!disabledReason;
  const looksDisabled = disabled || !!explainOnClick;
  return (
    <button
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={checked === undefined ? undefined : checked}
      aria-disabled={looksDisabled || undefined}
      data-testid={testId}
      data-tip={disabledReason || tip}
      className="pnv-menu-row"
      onMouseEnter={() => scope?.hoverRow()}
      onClick={() => {
        if (disabled) return;
        onSelect();
      }}
      style={{
        ...menuRowStyle(false),
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 16,
        cursor: looksDisabled ? "not-allowed" : "pointer",
        opacity: looksDisabled ? 0.5 : 1,
        color: tone === "primary" ? "var(--pnv-primary)" : tone === "developer" ? "var(--pnv-developer)" : "var(--pnv-text-body)",
        ...style,
      }}
    >
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}>
        {(checked !== undefined || scope?.gutter) && <Tick on={!!checked} />}
        {label}
      </span>
      <KeyHint keys={keys} />
    </button>
  );
}

export interface SubmenuProps {
  /** Stable among the submenus of one menu. */
  id: string;
  label: ReactNode;
  testId: string;
  listTestId: string;
  tip?: string;
  children: ReactNode;
  /** Extra style for the submenu's box (the Open ▸ catalogs are wider and scroll). */
  panelStyle?: CSSProperties;
  panelClassName?: string;
  /** Runs when the submenu opens. */
  onOpen?: () => void;
  /** Drawn after the label: a dot that says something waits inside. */
  mark?: ReactNode;
  /** Which side of the row it opens on; left for a menu at the window's right edge. */
  side?: "left" | "right";
  /** Keep the box inside the window, scrolling a list longer than that. */
  fitWindow?: boolean;
  /** Told whenever the submenu opens or closes. */
  onOpenChange?: (open: boolean) => void;
}

/** The room left under a submenu's box, at the window's foot. */
const FIT_MARGIN = 12;

/**
 * A row that opens a submenu beside it: "Open ▸". Hover, a click, Enter or
 * Right opens it, the keys putting the focus on its first row; Left or Escape
 * closes it, and so does hovering another row.
 */
export function Submenu({
  id, label, testId, listTestId, tip, children, panelStyle, panelClassName, onOpen, onOpenChange, mark, side = "right", fitWindow = false,
}: SubmenuProps) {
  const scope = useContext(SubmenuScopeContext);
  const open = scope?.active === id;
  const panelRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const show = () => {
    if (!open) onOpenRef.current?.();
    scope?.open(id);
  };
  const hide = useCallback(() => {
    if (scope?.active === id) scope.close();
  }, [scope, id]);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  useEffect(() => {
    onOpenChangeRef.current?.(open);
  }, [open]);
  useEffect(() => () => onOpenChangeRef.current?.(false), []);
  useDismiss(open, () => {
    hide();
    triggerRef.current?.focus();
  });

  // Left inside the submenu closes it (menuKeyDown sends this).
  useEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return;
    const onClose = () => hide();
    panel.addEventListener("pnv-submenu-close", onClose);
    return () => panel.removeEventListener("pnv-submenu-close", onClose);
  }, [open, hide]);

  // As tall as the window allows below where it opens: how far down that is
  // depends on the rows above it.
  const [maxHeight, setMaxHeight] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (!open || !fitWindow) return;
    const fit = () => {
      const top = panelRef.current?.getBoundingClientRect().top;
      if (top !== undefined) setMaxHeight(Math.max(0, Math.floor(window.innerHeight - top - FIT_MARGIN)));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [open, fitWindow]);

  // Opened with a key: its first row gets the focus.
  useEffect(() => {
    const trigger = triggerRef.current;
    if (!open || !trigger || trigger.dataset.focusSubmenu !== "true") return;
    delete trigger.dataset.focusSubmenu;
    const frame = requestAnimationFrame(() => focusRow(panelRef.current, 0));
    return () => cancelAnimationFrame(frame);
  }, [open]);

  return (
    <div style={{ position: "relative" }} onMouseEnter={show}>
      <button
        ref={triggerRef}
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid={testId}
        data-tip={tip}
        className="pnv-menu-row"
        onClick={(e) => {
          // detail 0: a key, not the pointer. Already open (the pointer rests
          // on the row, say), only the focus is left to move.
          const byKey = e.detail === 0;
          if (byKey && open) {
            delete e.currentTarget.dataset.focusSubmenu;
            focusRow(panelRef.current, 0);
          } else if (byKey) {
            e.currentTarget.dataset.focusSubmenu = "true";
          }
          show();
        }}
        style={{
          ...menuRowStyle(false),
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          color: "var(--pnv-text-body)",
        }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}>
          {scope?.gutter && <Tick on={false} />}
          {label}
          {mark}
        </span>
        <span aria-hidden="true" style={{ fontSize: "var(--pnv-fs-11)", color: "var(--pnv-text-faint)" }}>
          ▸
        </span>
      </button>
      {open && (
        <div
          ref={panelRef}
          role="menu"
          className={panelClassName}
          data-submenu=""
          data-testid={listTestId}
          aria-label={typeof label === "string" ? label : undefined}
          onKeyDown={(e) => menuKeyDown(e, (useMenuBarStore.getState().open ?? "file") as MenuBarId)}
          style={{
            position: "absolute",
            ...(side === "left" ? { right: "100%", marginRight: 4 } : { left: "100%", marginLeft: 4 }),
            top: -5,
            minWidth: 200,
            ...MENU_PANEL_STYLE,
            ...(fitWindow ? { maxHeight, overflowY: "auto" as const } : undefined),
            ...panelStyle,
          }}
        >
          {/* Its own scope: hovering its rows must not close it. */}
          <SubmenuScope>{children}</SubmenuScope>
        </div>
      )}
    </div>
  );
}
