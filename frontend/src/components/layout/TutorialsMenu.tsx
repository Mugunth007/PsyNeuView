/**
 * The guided walkthroughs (#1181) in the menu bar (#772).
 *
 * One list, `TutorialsList`, in three places: Help ▾ ▸ Tutorials and
 * PsyNeuView ▾ ▸ Tutorials, which are always there, and the bar's own
 * Tutorials ▾ button, hidden unless Settings ▸ Appearance ▸ Toolbar ▸ Show
 * Tutorials menu is on. The list comes straight from the walkthrough registry,
 * so a YAML file under `src/walkthroughs/` is in all of them.
 *
 * "Maybe later" on the first-launch offer (#1310) puts a reminder at the top
 * of the list and a dot on the way to it: on the Tutorials ▾ button when it is
 * shown, otherwise on Help ▾ and its Tutorials row.
 */
import { useEffect, useState } from "react";
import { Button } from "@/components/common/Button";
import { DisclosureArrow } from "@/components/common/Disclosure";
import { MENU_ROW_HOVER, toggleColours } from "@/components/common/toolbarStyles";
import { useMacMenuCommand } from "@/hooks/useMacMenu";
import { useMenuBarStore } from "@/stores/menuBarStore";
import { useOrientationOfferStore } from "@/stores/orientationOfferStore";
import { useTourStore } from "@/stores/tourStore";
import { useTutorialsMenuStore, visibleMenuGroups } from "@/stores/tutorialsMenuStore";
import { record as recordActivity } from "@/utils/activityLog";
import { MAC_MENU_COMMANDS } from "@/utils/macMenuCommands";
import { setMacMenuPart } from "@/utils/macMenuState";
import { shouldRemindFromMenu } from "@/utils/orientationOffer";
import { getWalkthrough, menuGroups, orientationWalkthroughs, type Walkthrough } from "@/utils/tourStep";
import { chooseTutorialStart } from "@/utils/tutorialGuard";
import { loadFoldedSections, saveFoldedSections, toggleFolded, unfoldActive } from "@/utils/tutorialsMenuFold";
import { MENU_PANEL_STYLE, MenuSeparator, Submenu, menuRowStyle, useMenuBarMenu } from "./menuBar";

/** The Tutorials row's id among the submenus of its menu. */
const SUBMENU_ID = "tutorials";

const LIST_WIDTH = 340;

/** A walkthrough's name in the list, with its place in its series. */
function walkthroughRowTitle(w: Walkthrough): string {
  const place = w.orientation ?? w.psyneulink;
  return place !== undefined ? `${place}. ${w.title}` : w.title;
}

/** Start a walkthrough; starting any part of the orientation answers its offer. */
function startWalkthrough(id: string) {
  const offer = useOrientationOfferStore.getState();
  if (orientationWalkthroughs().some((w) => w.id === id) && offer.choice !== "never") offer.choose("started");
  void chooseTutorialStart(id);
}

/** Whether the orientation's reminder is due. */
export function useTutorialsReminder(): boolean {
  return shouldRemindFromMenu(useOrientationOfferStore((s) => s.choice));
}

/** The dot that says the reminder is waiting, after a button's or a row's words. */
export function ReminderDot() {
  return (
    <span
      aria-hidden="true"
      data-testid="tutorials-reminder-dot"
      style={{ display: "inline-block", width: 7, height: 7, borderRadius: "50%", background: "var(--pnv-warning)", marginLeft: 6, verticalAlign: "middle" }}
    />
  );
}

/**
 * Open the list wherever it is now: the Tutorials ▾ button's menu when it is
 * shown, otherwise Help ▾ with Tutorials open. For the Mac app's Tutorials and
 * Walkthroughs menu item.
 */
export function openTutorialsList(): void {
  recordActivity("menu", "Tutorials menu opened");
  const bar = useMenuBarStore.getState();
  if (useTutorialsMenuStore.getState().showMenu) bar.setOpen("tutorials");
  else bar.setOpen("help", SUBMENU_ID);
}

/** The list itself; `onDone` closes the menu it is in. */
function TutorialsList({ onDone }: { onDone: () => void }) {
  const activeTourId = useTourStore((s) => s.activeTourId);
  const stopTour = useTourStore((s) => s.stopTour);
  // #136: the course's section can be hidden from Settings; hidden means
  // left out of the list, nothing more (a course walkthrough still opens
  // by link).
  const hideCourse = useTutorialsMenuStore((s) => s.hideCourse);
  const groups = visibleMenuGroups(menuGroups(), hideCourse);
  // #8: section headings fold, like the Open menu's. Remembered; the running
  // walkthrough's section opens whenever the list does.
  const [folded, setFolded] = useState<Set<string>>(() => loadFoldedSections());
  useEffect(() => {
    setFolded((prev) => {
      const next = unfoldActive(prev, groups, activeTourId);
      if (next !== prev) saveFoldedSections(next);
      return next;
    });
    // Once as the list opens, and when another walkthrough starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTourId]);
  const toggleGroup = (id: string) =>
    setFolded((prev) => {
      const next = toggleFolded(prev, id);
      saveFoldedSections(next);
      return next;
    });
  // #1310: the reminder, until a part of the orientation is started or the
  // reminder is dismissed.
  const remind = useTutorialsReminder();
  const refreshOffer = useOrientationOfferStore((s) => s.refresh);
  useEffect(() => refreshOffer(), [refreshOffer]);
  const orientationParts = orientationWalkthroughs();
  const firstPart = orientationParts[0];
  const orientationMinutes = orientationParts.reduce((sum, w) => sum + (w.minutes ?? 3), 0);
  const start = (id: string) => {
    startWalkthrough(id);
    onDone();
  };

  return (
    <>
      {remind && firstPart && (
        <div
          data-testid="walkthrough-offer-reminder"
          style={{ margin: 4, padding: "6px 8px", fontSize: "var(--pnv-fs-12)", color: "var(--pnv-warning-text-on-tint)", background: "var(--pnv-warning-tint)", border: "1px solid var(--pnv-warning-border)", borderRadius: 5 }}
        >
          You put off the orientation. It's {orientationParts.length} short parts, about {orientationMinutes} minutes in all.{" "}
          <Button kind="link" data-testid="walkthrough-offer-reminder-start" onClick={() => start(firstPart.id)}>
            Start part 1
          </Button>
          {" · "}
          <button
            type="button"
            data-testid="walkthrough-offer-reminder-dismiss"
            onClick={() => useOrientationOfferStore.getState().choose("never")}
            style={{ border: "none", background: "none", color: "var(--pnv-warning-tag-text)", cursor: "pointer", padding: 0, font: "inherit" }}
          >
            Don't remind me
          </button>
        </div>
      )}
      {groups.map((group) => (
        <div key={group.title} data-testid={`walkthrough-group-${group.id}`}>
          <button
            type="button"
            data-testid={`tutorials-section-${group.id}`}
            aria-expanded={!folded.has(group.id)}
            onClick={() => toggleGroup(group.id)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              width: "100%",
              border: "none",
              background: "none",
              cursor: "pointer",
              textAlign: "left",
              fontSize: "var(--pnv-fs-10)",
              fontWeight: 600,
              color: "var(--pnv-text-faint)",
              padding: "4px 8px 2px",
              textTransform: "uppercase",
              letterSpacing: 0.5,
              fontFamily: "inherit",
              lineHeight: "inherit",
            }}
          >
            {/* The one row arrow (#418), as in the Open menu's section headings. */}
            <DisclosureArrow open={!folded.has(group.id)} small />
            <span>{group.title}</span>
            {folded.has(group.id) && (
              <span style={{ marginLeft: "auto", fontWeight: 400, textTransform: "none", letterSpacing: 0 }}>
                {group.walkthroughs.length}
              </span>
            )}
          </button>
          {!folded.has(group.id) &&
            group.walkthroughs.map((w) => (
              <button
                key={w.id}
                data-testid={`walkthrough-${w.id}`}
                onClick={() => start(w.id)}
                data-tip={w.model ? `Runs against ${w.model}` : "Builds its own model — start from anywhere"}
                style={{
                  ...menuRowStyle(activeTourId === w.id),
                  display: "flex",
                  alignItems: "baseline",
                  justifyContent: "space-between",
                  gap: 10,
                }}
                onMouseEnter={(e) => {
                  if (activeTourId !== w.id) e.currentTarget.style.background = MENU_ROW_HOVER;
                }}
                onMouseLeave={(e) => {
                  if (activeTourId !== w.id) e.currentTarget.style.background = "transparent";
                }}
              >
                <span>{walkthroughRowTitle(w)}</span>
                <span style={{ fontSize: "var(--pnv-fs-10)", color: "var(--pnv-text-faint)", whiteSpace: "nowrap" }}>
                  {w.course ? `${w.course} · ` : ""}
                  {w.steps.length} step{w.steps.length === 1 ? "" : "s"}
                  {w.minutes !== undefined ? ` · ~${w.minutes} min` : ""}
                </span>
              </button>
            ))}
        </div>
      ))}
      {activeTourId && (
        <>
          <MenuSeparator />
          <button
            data-testid="walkthrough-stop"
            onClick={() => {
              stopTour();
              onDone();
            }}
            style={menuRowStyle(false)}
            onMouseEnter={(e) => (e.currentTarget.style.background = MENU_ROW_HOVER)}
            onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
          >
            Stop the current walkthrough
          </button>
        </>
      )}
    </>
  );
}

/** "Tutorials ▸" in Help ▾ and PsyNeuView ▾: a row that opens the list beside it. */
export function TutorialsSubmenu({
  menu,
  testId,
  side,
  dot = false,
  onDone,
}: {
  /** The menu it is in, for the activity log. */
  menu: string;
  testId: string;
  side?: "left" | "right";
  dot?: boolean;
  onDone: () => void;
}) {
  return (
    <Submenu
      id={SUBMENU_ID}
      label="Tutorials"
      mark={dot ? <ReminderDot /> : undefined}
      testId={testId}
      listTestId="walkthrough-menu-list"
      tip="Guided walkthroughs, starting with PsyNeuView First Steps"
      side={side}
      fitWindow
      panelStyle={{ width: LIST_WIDTH, boxSizing: "border-box" }}
      onOpen={() => recordActivity("menu", `${menu} ▸ Tutorials opened`)}
    >
      <TutorialsList onDone={onDone} />
    </Submenu>
  );
}

/**
 * What the Mac app's native menus need (PsyNeuView-MacApp#110): the same
 * walkthroughs under the same headings, and whether its own Tutorials menu is
 * shown, which follows the button here (#772). Mounted with the toolbar,
 * whether or not the button is.
 */
function useMacTutorials() {
  const activeTourId = useTourStore((s) => s.activeTourId);
  const stopTour = useTourStore((s) => s.stopTour);
  const hideCourse = useTutorialsMenuStore((s) => s.hideCourse);
  const showMenu = useTutorialsMenuStore((s) => s.showMenu);
  useMacMenuCommand(MAC_MENU_COMMANDS.startWalkthrough, { enabled: true }, (id) => {
    if (!id || !getWalkthrough(id)) return;
    startWalkthrough(id);
    useMenuBarStore.getState().setOpen(null);
  });
  useMacMenuCommand(MAC_MENU_COMMANDS.stopWalkthrough, { enabled: !!activeTourId }, () => stopTour());
  useEffect(() => {
    setMacMenuPart({
      showTutorialsMenu: showMenu,
      tutorials: visibleMenuGroups(menuGroups(), hideCourse).map((group) => ({
        title: group.title,
        entries: group.walkthroughs.map((w) => ({
          which: w.id,
          title: walkthroughRowTitle(w),
          checked: w.id === activeTourId,
        })),
      })),
    });
  }, [hideCourse, activeTourId, showMenu]);
}

/** The bar's Tutorials ▾, when Show Tutorials menu is on (#772). */
export function TutorialsMenu() {
  useMacTutorials();
  const shown = useTutorialsMenuStore((s) => s.showMenu);
  return shown ? <TutorialsMenuButton /> : null;
}

function TutorialsMenuButton() {
  const activeTourId = useTourStore((s) => s.activeTourId);
  // One of the menu bar's menus (#712): hovering from View opens it.
  const { open, close, ref, triggerProps, onMenuKeyDown } = useMenuBarMenu("tutorials", () =>
    recordActivity("menu", "Tutorials menu opened"),
  );
  const remind = useTutorialsReminder();
  return (
    <div ref={ref} style={{ position: "relative", display: "inline-block" }}>
      <button
        {...triggerProps}
        data-testid="walkthrough-menu"
        data-reminder={remind ? "true" : undefined}
        style={{
          fontSize: "var(--pnv-fs-13)",
          padding: "4px 10px",
          cursor: "pointer",
          ...toggleColours(!!(open || activeTourId)),
          borderRadius: 4,
        }}
        data-tip={remind ? "Guided walkthroughs — the orientation is waiting for you" : "Guided walkthroughs"}
      >
        Tutorials {"▾"}
        {remind && <ReminderDot />}
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Tutorials"
          data-testid="walkthrough-menu-list"
          data-pnv-menu="Tutorials"
          onKeyDown={onMenuKeyDown}
          style={{
            ...MENU_PANEL_STYLE,
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            minWidth: LIST_WIDTH,
            // The list outgrows a short window; scroll inside the window instead of off its bottom.
            maxHeight: "calc(100vh - 56px)",
            overflowY: "auto",
          }}
        >
          <TutorialsList onDone={close} />
        </div>
      )}
    </div>
  );
}
