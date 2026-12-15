/**
 * Top toolbar with file operations, model browser, and demo models.
 */

import { ERROR_ID_HEADER } from "@/utils/errorDetails";
import { DisclosureArrow } from "@/components/common/Disclosure";
import { Z_MENU, DIALOG_SCRIM_BOTTOM } from "@/constants/zLayers";
import { Fragment, useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from "react";
import { ModelTitle } from "./ModelTitle";
import { BADGE_ROWS, BadgeCompactContext, TITLE_BLOCK_HEIGHT, chip, useBadgesCompact } from "./badgeChip";
import { FORMAT_BADGE, FORMAT_EXPLANATION, FORMAT_NAME, convertNote, modelFormat } from "@/utils/modelFormat";
import { ConvertButton } from "@/components/common/DiagnosticPanel";
import { useLayoutUpdateStore } from "@/stores/layoutUpdateStore";
import { useModelIdentityStore } from "@/stores/modelIdentityStore";
import { errorDetail } from "@/utils/errorDetail";
import { Button } from "@/components/common/Button";
import { resetPanelLayout } from "@/utils/resetPanelLayout";
import { MENU_ROW_HOVER, toggleColours } from "@/components/common/toolbarStyles";
import { useModelStore } from "@/stores/modelStore";
import { useGraphSettings } from "@/stores/graphSettingsStore";
import { useTourStore } from "@/stores/tourStore";
import { useCatalogOpener } from "@/stores/catalogOpenerStore";
import { getWalkthrough, menuGroups, orientationWalkthroughs, type Walkthrough } from "@/utils/tourStep";
import { useTutorialsMenuStore, visibleMenuGroups } from "@/stores/tutorialsMenuStore";
import { loadFoldedSections, saveFoldedSections, toggleFolded, unfoldActive } from "@/utils/tutorialsMenuFold";
import { readOfferChoice, shouldRemindFromMenu, writeOfferChoice } from "@/utils/orientationOffer";
import { useNotificationStore } from "@/stores/notificationStore";
import { PresenceIndicator } from "@/components/common/PresenceIndicator";
import { AppUpdateNotice } from "@/components/common/AppUpdateNotice";
import { importModelFiles, IMPORT_ACCEPT_ATTR } from "@/utils/importModelFiles";
import { useStatusStore } from "@/stores/statusStore";
import { useLayoutStore, type AnyPanel, type LayoutPreset } from "@/stores/layoutStore";
import { usePaletteStore } from "@/stores/paletteStore";
import { displayBinding } from "@/shortcuts/binding";
import { runCommand } from "@/shortcuts/commands";
import { setPanelVisibleOrExplain } from "@/shortcuts/lastPanel";
import { useResolvedShortcuts, useShortcutKeys } from "@/shortcuts/useAppShortcuts";
import { focusComposition } from "@/utils/nodeActions";
import { hasFileBridge, pickSavePath } from "@/utils/fileBridge";
import { exportAndTell } from "@/utils/exportAndTell";
import { logLoadPerf } from "@/utils/loadPerf";
import { PromptModal, type PromptChoice } from "@/components/common/PromptModal";
import { NEW_MODEL_STARTERS, newModelNameProblem, newModelSource, suggestNewModelName, type NewModelStarter } from "@/utils/newModel";
import { DialogCloseButton, DialogHeader } from "@/components/common/dialog/DialogHeader";
import { useDismiss } from "@/components/common/dialog/useDismiss";
import { FileBrowserModal } from "@/components/common/FileBrowserModal";
import { pickModelPathNatively, usesNativePanel } from "@/utils/openFromPath";
import {
  SAVE_FORMATS,
  getFormatById,
  describeDestinations,
  type SaveDestination,
} from "@/components/common/exportFormats";
import { SettingsPanel } from "@/components/common/SettingsPanel";
import { DeveloperBadge } from "@/components/common/DeveloperBadge";
import { DeveloperModeIndicator } from "./DeveloperModeIndicator";
import { AppMenu, HelpMenu, OPEN_TUTORIALS_MENU } from "./HelpMenu";
import { MAC_MENU_COMMANDS, onMacMenuCommand } from "@/utils/macMenuCommands";
import { restartToUpdate } from "@/utils/restartToUpdate";
import { setMacMenuPart } from "@/utils/macMenuState";
import { useMacMenuCommand, useMacMenuKeys, useMacMenuSurroundings, useMacUndoCommands } from "@/hooks/useMacMenu";
import { restartPsyNeuView } from "@/utils/restartPsyNeuView";
import { restartModelEngine } from "@/utils/modelEngine";
import { onOpenSettings, type SettingsSectionId } from "@/components/common/settings/sections";
import { hasSettingsBridge, onOpenAboutRequest, onOpenSettingsRequest } from "@/utils/macAppSettings";
import {
  DEFAULT_SECTION_ORDER,
  SECTION_ORDER_CHANGED,
  getCollapsedSectionsDefaultingToFolded,
  SECTION_LABELS,
  canMoveSection,
  catalogSectionId,
  getSectionOrder,
  getShownDevSections,
  isSectionVisible,
  isShownOnlyByDeveloperMode,
  type SectionId,
  persistCollapsedSections,
  persistSectionOrder,
} from "@/stores/openMenuOrder";
import { useCatalogStore } from "@/stores/catalogStore";
import { UndoRedoButtons, useUndoRedoState } from "@/components/common/UndoRedoButtons";
import { useMenuBarStore } from "@/stores/menuBarStore";
import { useSyncStore } from "@/stores/syncStore";
import { MENU_PANEL_STYLE, MenuItem, MenuSeparator, Submenu, SubmenuScope, menuRowStyle, useMenuBarMenu } from "./menuBar";
import { HistoryPanel } from "@/components/common/HistoryPanel";
import { useChangesSinceSaveStore } from "@/stores/changesSinceSaveStore";
import { GithubFileLoaderModal } from "@/components/common/GithubFileLoaderModal";
import {
  DeveloperTestsModal,
  type ExtractedTest,
} from "@/components/common/DeveloperTestsModal";
import { useUIStore } from "@/stores/uiStore";
import { isManaged, isOwnCheckout, isProtected, usePnlSourceStore } from "@/stores/pnlSourceStore";
import { useEditLockStore } from "@/stores/editLockStore";
import { onPnlSourceChanged } from "@/utils/pnlSourceEvents";
import { checkNameClashes } from "@/utils/nameClashes";
import { RECENT_PATHS_CHANGED, addRecentPath, getRecentPaths, removeRecentPath } from "@/utils/recentPaths";
import { pnlSourceLabel, sourceSwitchNote, type PsyNeuLinkInfo } from "@/utils/pnlSources";
import { abbreviateHome } from "@/components/common/settings/shared";
import { record as recordActivity } from "@/utils/activityLog";
import { causedBy } from "@/utils/waitLog";
import { noteModelOrigin } from "@/utils/diagnostics";
import { windowRequest } from "@/utils/appWindow";
import {
  chooseTutorialStart,
  discardIsApproved,
  followSavedCopy,
  guardOpen,
  isTutorialCopy,
  walkthroughMayReplace,
  newModelStarter,
  noteNewModel,
  noteTutorialModel,
  tutorialCopyFor,
  useTutorialChoice,
} from "@/utils/tutorialGuard";
import { applyTutorialViewModes } from "@/utils/tutorialView";
import { SAVE_COPY_EVENT, requestSaveCopy } from "@/utils/saveRequest";
import { OPEN_PATH_EVENT } from "@/utils/openRequest";
import { HOSTED_NOTE, useCheckpointsStore } from "@/stores/checkpointsStore";
import { DIARY_HOSTED_NOTE, useDiaryStore } from "@/stores/diaryStore";
import { DiaryRecordingPill } from "./DiaryRecordingPill";
import { saveButtonState, useSaveButtonStore } from "@/stores/saveButtonStore";
import { useAutosaveStore } from "@/stores/autosaveStore";
import { stripProtectionLine } from "@/utils/protectionLine";
import { AutosaveStatus } from "./AutosaveStatus";
import { EditingPsyNeuLinkMark } from "./EditingPsyNeuLinkMark";
import { useAskModelAccess, useModelAccess } from "@/hooks/useModelAccess";
import { useModelTagsStore } from "@/stores/modelTagsStore";
import { appendModelView, modelViewOptions, showGraphLoadRequest } from "@/utils/showGraphLoadRequest";
import { beginModelOpen, isNewestModelOpen, reportFailedOpen } from "@/utils/modelOpenSequence";
import { ioRowViolations } from "@/utils/ioRows";
import { canvasTidyHandle, onCanvasNodesChanged } from "@/stores/ioRowsStore";

/** Opening the File menu (the Open menu until #712), in the activity log and as the cause of its requests (#176). */
const OPEN_MENU_OPENED = "File menu opened";
/** Opening File ▸ Open, where the catalogs are (#712). */
const CATALOGS_OPENED = "File ▸ Open opened";
const EXAMPLES_SECTION_EXPANDED = "PsyNeuLink examples expanded";
const EXPANDED_FOLDERS_KEY = "psyneuview.loadModelDropdown.expandedFolders";
const REFERENCE_ORDER_KEY = "psyneuview.referenceModels.order";

interface DemoModel {
  name: string;
  title: string;
  pristine_path: string;
  /** #543: "examples" for the models in the install's models/custom. */
  group?: string;
}

interface UserModel {
  name: string;
  title: string;
  path: string;
  relative: string;
  directory: string;
  folder: string | null;
}

interface LibraryModel {
  name: string;
  title: string;
  path: string;
}

interface ReferenceModel {
  name: string;
  title: string;
  pristine_path: string;
}

function getExpandedFolders(): Set<string> {
  try {
    const raw = localStorage.getItem(EXPANDED_FOLDERS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed) : new Set();
  } catch {
    return new Set();
  }
}

function persistExpandedFolders(folders: Set<string>) {
  localStorage.setItem(EXPANDED_FOLDERS_KEY, JSON.stringify(Array.from(folders)));
}

function getReferenceOrder(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(REFERENCE_ORDER_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistReferenceOrder(names: string[]) {
  localStorage.setItem(REFERENCE_ORDER_KEY, JSON.stringify(names));
}

// Apply the user's saved order to the curated reference-model list. Known
// names sort by saved rank; names not in the saved order (e.g. newly added
// reference models) keep their curated position at the end.
function applyReferenceOrder(models: ReferenceModel[]): ReferenceModel[] {
  const order = getReferenceOrder();
  if (order.length === 0) return models;
  const rank = new Map(order.map((n, i) => [n, i]));
  return [...models].sort((a, b) => {
    const ra = rank.has(a.name) ? (rank.get(a.name) as number) : Number.POSITIVE_INFINITY;
    const rb = rank.has(b.name) ? (rank.get(b.name) as number) : Number.POSITIVE_INFINITY;
    return ra - rb;
  });
}

const itemStyle: React.CSSProperties = {
  display: "block",
  width: "100%",
  textAlign: "left",
  padding: "8px 12px",
  border: "none",
  background: "none",
  cursor: "pointer",
  fontSize: "var(--pnv-fs-13)",
  borderBottom: "1px solid var(--pnv-surface-sunken)",
};

const sectionHeaderStyle: React.CSSProperties = {
  padding: "6px 12px",
  fontSize: "var(--pnv-fs-11)",
  color: "var(--pnv-text-secondary)",
  background: "var(--pnv-surface-sunken)",
  borderTop: "1px solid var(--pnv-border-light)",
  borderBottom: "1px solid var(--pnv-border-light)",
  fontWeight: 700,
};

/** One known MDF round-trip gap in the model, from /api/model/mdf-gaps. */
interface MdfGap {
  issue: number;
  upstream: string | null;
  severity: "warning" | "info";
  title: string;
  detail: string;
  items: string[];
}

export function Toolbar() {
  const filePath = useModelStore((s) => s.filePath);
  // #409: Save's tooltip names this platform's key, as rebound (⌘S on a Mac).
  const saveKeys = useShortcutKeys("model.save");
  const source = useModelStore((s) => s.source);
  const savedSource = useModelStore((s) => s.savedSource);
  const setFilePath = useModelStore((s) => s.setFilePath);
  const loadModelFromServer = useModelStore((s) => s.loadModelFromServer);
  const setSource = useModelStore((s) => s.setSource);
  const bundleOrigin = useModelStore((s) => s.bundleOrigin);
  const setBundleOrigin = useModelStore((s) => s.setBundleOrigin);
  const currentReference = useModelStore((s) => s.currentReference);
  const setCurrentReference = useModelStore((s) => s.setCurrentReference);
  const gscConditions = useModelStore((s) => s.gscConditions);
  const compositionOptions = useModelStore((s) => s.compositionOptions);
  // #717: the Flatten / PyTorch view modes live in the composition selector.
  const flatView = useGraphSettings((s) => s.flat);
  const pytorchView = useGraphSettings((s) => s.pytorch);
  const activeCompForView = useModelStore((s) => s.activeComposition);
  const compositionMetaForView = useModelStore((s) => s.compositionMeta);
  const activeIsAutodiff = !!(
    activeCompForView && compositionMetaForView[activeCompForView]?.isAutodiff
  );
  const addNotification = useNotificationStore((s) => s.addNotification);
  const clearNotifications = useNotificationStore((s) => s.clearAll);

  // The File menu (#712), which took in the Open menu: one of the menu bar's
  // menus, so hovering from it to Edit or View opens those instead.
  const fileMenu = useMenuBarMenu("file", () => {
    recordActivity("menu", OPEN_MENU_OPENED);
    causedBy(OPEN_MENU_OPENED, () => {
      refreshUserModels();
      void refreshCatalogs();
    });
  });
  const dropdownOpen = fileMenu.open;
  const setDropdownOpen = fileMenu.setOpen;
  // File ▸ Open, the catalogs: whether it is on show, for the examples' marks.
  const [catalogsShown, setCatalogsShown] = useState(false);
  const [recentPaths, setRecentPaths] = useState<string[]>(getRecentPaths());
  const [demos, setDemos] = useState<DemoModel[]>([]);
  const [referenceModels, setReferenceModels] = useState<ReferenceModel[]>([]);
  // How many of the two bundled lists (demos, reference models) have answered.
  // A walkthrough looks its model up by name in both, so it waits for both.
  const [bundledListsSettled, setBundledListsSettled] = useState(0);
  const [reorderReference, setReorderReference] = useState(false);
  const [refDragIndex, setRefDragIndex] = useState<number | null>(null);
  const [libraryModels, setLibraryModels] = useState<LibraryModel[]>([]);
  // PsyNeuLink's own examples, live from the active source's Scripts/ (#843).
  const [pnlExamples, setPnlExamples] = useState<LibraryModel[]>([]);
  // Per-example load status for the live-section badges (#843/#839): loads,
  // or fails. There is no run pass (#175).
  const [pnlStatus, setPnlStatus] = useState<Record<string, { load: string; error?: string; nodes?: number }>>({});
  const pnlStatusFetched = useRef(false);
  // What put the examples on show, for the wait log: opening the menu with
  // the section already expanded, or expanding it (#175).
  const pnlStatusCause = useRef(OPEN_MENU_OPENED);
  const [userModels, setUserModels] = useState<UserModel[]>([]);
  const [currentDemo, setCurrentDemo] = useState<string | null>(null);
  const [pristineSource, setPristineSource] = useState<string | null>(null);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  // The open model's file has a protection line (#1346): a .py copy is
  // written without it, and the dialog says so.
  const copyStartsUnprotected = useEditLockStore(
    (st) => st.rule === "protected" || st.rule === "protectedPermanently" || st.unlockedHere,
  );
  // "Save a copy as…" asks two independent questions (#1067): which format,
  // and where it goes. They used to be one — .py meant server, anything else
  // meant download — which reads fine locally and misleads badly in a
  // container, where "saved" means "in a container you cannot browse".
  const [saveAsFormat, setSaveAsFormat] = useState("py");
  const [saveAsDest, setSaveAsDest] = useState<SaveDestination>("server");
  // Undefined on a backend predating the deployment block; the destination
  // labels fall back to wording that is true either way.
  const [deploymentMode, setDeploymentMode] = useState<string | undefined>();
  const [exporting, setExporting] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Which section Settings opens on: the one asked for, or null for the last
  // one shown (#1290). The Mac app's Settings… (⌘,) opens this same Settings
  // (PsyNeuView-MacApp#200), on the last section.
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId | null>(null);
  const openSettingsAt = useCallback((section: SettingsSectionId | null) => {
    setSettingsSection(section);
    setSettingsOpen(true);
  }, []);
  useEffect(() => onOpenSettingsRequest(() => openSettingsAt(null)), [openSettingsAt]);
  // The Mac app's About PsyNeuView opens Settings ▸ About: one home for About (#729).
  useEffect(() => onOpenAboutRequest(() => openSettingsAt("about")), [openSettingsAt]);
  // The Mac app's own PsyNeuView, Help and Tutorials menus run the page's commands (#729).
  useEffect(() => {
    const offs = [
      onMacMenuCommand(MAC_MENU_COMMANDS.restartPsyNeuView, () => void restartPsyNeuView()),
      // The update is ready and the person chose to restart (PsyNeuView-MacApp#130).
      onMacMenuCommand(MAC_MENU_COMMANDS.restartToUpdate, () => void restartToUpdate()),
      onMacMenuCommand(MAC_MENU_COMMANDS.restartEngine, () => void restartModelEngine()),
      onMacMenuCommand(MAC_MENU_COMMANDS.openTutorials, () => window.dispatchEvent(new CustomEvent(OPEN_TUTORIALS_MENU))),
    ];
    return () => offs.forEach((off) => off());
  }, []);
  useEffect(() => onOpenSettings(openSettingsAt), [openSettingsAt]);
  const [githubLoaderOpen, setGithubLoaderOpen] = useState(false);
  const [devTestsOpen, setDevTestsOpen] = useState(false);
  const developerMode = useUIStore((s) => s.developerMode);
  const [promptState, setPromptState] = useState<{
    title: string;
    message: string;
    placeholder?: string;
    defaultValue?: string;
    validate?: (value: string) => string | null;
    choice?: PromptChoice;
    onSubmit: (value: string, choice?: string) => void;
  } | null>(null);
  // Plain-web file navigator for "Open from path" (#618).
  const [fileBrowserOpen, setFileBrowserOpen] = useState(false);
  const [saveAsName, setSaveAsName] = useState("");
  // Native-picker destination override (#347); "" = backend default dir.
  const [saveAsDir, setSaveAsDir] = useState("");
  const [defaultSaveDir, setDefaultSaveDir] = useState<string>("");
  // Resolved on-disk source dir per catalog, for the header tooltips (#853).
  const [catalogSources, setCatalogSources] = useState<{
    references?: string;
    demos?: string;
    library?: string | null;
    examples?: string | null;
    myModels?: string;
    pnlGit?: {
      repo?: string | null;
      branch?: string | null;
      commit?: string | null;
      behind?: number | null;
    } | null;
    /** The installed PsyNeuLink, which the Library and Examples come from (#1295). */
    pnl?: PsyNeuLinkInfo | null;
  }>({});
  // #1295: right after a PsyNeuLink switch, the menu says once what changed.
  // Armed by the switch announcement, written when the new source arrives,
  // shown until dismissed; the next switch starts over.
  const [switchNoteArmed, setSwitchNoteArmed] = useState(false);
  const [switchNote, setSwitchNote] = useState<string | null>(null);
  // The source known when the switch was announced: the note waits for the
  // refetched one, not for what the menu still held from before.
  const pnlBeforeSwitchRef = useRef<PsyNeuLinkInfo | null | undefined>(undefined);
  useEffect(() => {
    if (!switchNoteArmed || !catalogSources.pnl || catalogSources.pnl === pnlBeforeSwitchRef.current) return;
    setSwitchNoteArmed(false);
    setSwitchNote(sourceSwitchNote(catalogSources.pnl));
  }, [switchNoteArmed, catalogSources.pnl]);
  const catalogSourcesRef = useRef(catalogSources);
  catalogSourcesRef.current = catalogSources;
  const projectFolder = useCatalogStore((s) => s.projectFolder);
  // What each Open menu section's heading says about where it comes from.
  const pnlSectionSource = pnlSourceLabel(catalogSources.pnl);
  const INCLUDED_SOURCE = "included with PsyNeuView";
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() =>
    getExpandedFolders()
  );
  const dropdownRef = fileMenu.ref;

  const toggleFolder = (folder: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folder)) next.delete(folder);
      else next.add(folder);
      persistExpandedFolders(next);
      return next;
    });
  };

  // Collapsible top-level catalog sections in the Open menu (#845).
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() =>
    getCollapsedSectionsDefaultingToFolded()
  );
  // #1135: the order of the four top-level sections, draggable by their headers.
  // #1229: the user's own catalogs are sections too, ordered and folded alike.
  const catalogs = useCatalogStore((s) => s.catalogs);
  const refreshCatalogs = useCatalogStore((s) => s.refresh);
  const catalogIds = useMemo(() => catalogs.map((c) => catalogSectionId(c.id)), [catalogs]);
  const [sectionOrder, setSectionOrder] = useState<string[]>(() => getSectionOrder());
  const [sectionDragId, setSectionDragId] = useState<string | null>(null);
  useEffect(() => setSectionOrder(getSectionOrder(catalogIds)), [catalogIds]);

  // The order can also be changed from Settings (#1135). Without this, the menu
  // keeps rendering whatever it read at mount and only catches up on reload —
  // so a move in Settings appeared to do nothing until the page was refreshed.
  // Catalogs still under development show only when asked for (#1228).
  const [shownDevSections, setShownDevSections] = useState<Set<string>>(getShownDevSections);
  const tourRunning = useTourStore((s) => s.activeTourId !== null);
  const sectionVisible = (id: string) =>
    isSectionVisible(id, { developerMode, tourRunning, shown: shownDevSections });
  // #1291: a section on the menu only because of developer mode says so.
  const sectionLabel = (id: SectionId) => (
    <>
      {SECTION_LABELS[id]}
      {isShownOnlyByDeveloperMode(id, { developerMode, tourRunning, shown: shownDevSections }) && (
        <DeveloperBadge />
      )}
    </>
  );

  useEffect(() => {
    const refresh = () => {
      setSectionOrder(getSectionOrder(catalogIds));
      setShownDevSections(getShownDevSections());
    };
    window.addEventListener(SECTION_ORDER_CHANGED, refresh);
    return () => window.removeEventListener(SECTION_ORDER_CHANGED, refresh);
  }, [catalogIds]);

  const moveSection = (from: string, to: string) => {
    // Only sections in the order move; "Recent" has a header but no place in it.
    if (from === to || !sectionOrder.includes(from) || !sectionOrder.includes(to)) return;
    // The catalogs under development stay below the everyday sections (#1295).
    if (!canMoveSection(sectionOrder, sectionOrder.indexOf(from), sectionOrder.indexOf(to))) return;
    setSectionOrder((prev) => {
      const next = prev.filter((id) => id !== from);
      next.splice(next.indexOf(to), 0, from);
      persistSectionOrder(next);
      return next;
    });
  };
  const isSectionCollapsed = (id: string) => collapsedSections.has(id);
  const toggleSection = (id: string) => {
    if (id === "examples" && collapsedSections.has(id)) {
      recordActivity("menu", EXAMPLES_SECTION_EXPANDED);
      pnlStatusCause.current = EXAMPLES_SECTION_EXPANDED;
    }
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      persistCollapsedSections(next);
      return next;
    });
  };
  // Catalog header tooltip: the section's lineage plus the exact on-disk source
  // directory it's read from (#853), e.g. so you can see whether "PsyNeuLink
  // Library" points into the installed package vs your vendored Reference Models.
  const withPath = (desc: string, path?: string | null) =>
    path ? `${desc}\n\nSource: ${path}` : desc;

  // For PsyNeuLink-sourced catalogs (Library / Examples), append the active
  // clone's repo/branch/commit and freshness. `behind` is vs the last-fetched
  // origin ref (not a live remote check) — clone_manager fetches on source
  // re-select, so a non-zero count means the local clone is pinned behind that
  // last sync (#853).
  const gitSuffix = (g?: typeof catalogSources.pnlGit) => {
    if (!g || !g.commit) return "";
    let line = `${g.repo ?? ""} ${g.branch ?? "(detached)"} @ ${g.commit}`.trim();
    if (g.behind != null) {
      line +=
        g.behind > 0
          ? ` · ${g.behind} behind origin (as of last fetch — re-select the source to update)`
          : " · up to date with origin (as of last fetch)";
    }
    return `\n${line}`;
  };

  // Clickable catalog-section header with a fold chevron. `right` renders extra
  // controls (e.g. the reference reorder toggle) that must not trigger the fold.
  const renderSectionHeader = (
    id: string,
    label: React.ReactNode,
    opts?: {
      style?: React.CSSProperties;
      title?: string;
      right?: React.ReactNode;
      /** Where the section's models come from, in a few quiet words (#1295). */
      source?: string | null;
    },
  ) => (
    <div
      // #1135: drag a header to reorder the sections. The whole header is the
      // handle, but the toggle button inside it stays clickable — a drag has to
      // start with a movement, so a plain click still folds.
      // Stable handle per section, for the guided walkthroughs (#1310).
      data-testid={`open-menu-section-${id}`}
      draggable
      onDragStart={(e) => {
        setSectionDragId(id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onDragOver={(e) => {
        if (sectionDragId && sectionDragId !== id) e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        if (sectionDragId) moveSection(sectionDragId, id);
        setSectionDragId(null);
      }}
      onDragEnd={() => setSectionDragId(null)}
      style={{
        ...sectionHeaderStyle,
        ...opts?.style,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 6,
        cursor: "grab",
        // Show where a drop would land, rather than leaving the drag unanswered.
        opacity: sectionDragId === id ? 0.4 : 1,
        borderTop:
          sectionDragId && sectionDragId !== id
            ? "2px solid transparent"
            : undefined,
      }}
      data-tip={opts?.title ?? "Drag to reorder this section"}
    >
      <button
        onClick={() => toggleSection(id)}
        aria-expanded={!isSectionCollapsed(id)}
        style={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          gap: 6,
          border: "none",
          background: "none",
          cursor: "pointer",
          padding: 0,
          font: "inherit",
          color: "inherit",
          fontWeight: "inherit",
          textAlign: "left",
        }}
      >
        {/* The one row arrow (#418), as in the Components panel and Settings. */}
        <DisclosureArrow open={!isSectionCollapsed(id)} small />
        {/* The name stays on one line; a long source path is what shortens.
            It used to squeeze "My Project Folder" onto three lines. */}
        <span style={{ whiteSpace: "nowrap", flexShrink: 0 }}>{label}</span>
        {opts?.source && (
          <span
            data-testid="open-menu-section-source"
            style={{
              marginLeft: "auto",
              paddingLeft: 10,
              fontSize: "var(--pnv-fs-10)",
              fontWeight: 400,
              color: "var(--pnv-text-faint)",
              textTransform: "none",
              letterSpacing: 0,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              maxWidth: 300,
              minWidth: 0,
            }}
          >
            {opts.source}
          </span>
        )}
      </button>
      {opts?.right}
    </div>
  );

  // Fetch demos and user models on mount
  useEffect(() => {
    fetch("/api/demos")
      .then((r) => r.json())
      .then((data) => setDemos(data.demos || []))
      .catch(() => {})
      .finally(() => setBundledListsSettled((n) => n + 1));
    fetch("/api/reference-models")
      .then((r) => r.json())
      .then((data) => setReferenceModels(applyReferenceOrder(data.models || [])))
      .catch(() => {})
      .finally(() => setBundledListsSettled((n) => n + 1));
    refreshPnlCatalogs();
    refreshUserModels();
    void useCatalogStore.getState().refresh();
    fetch("/api/models/dirs")
      .then((r) => r.json())
      .then((data) => setDefaultSaveDir(data.default_save_dir || ""))
      .catch(() => {});
  }, []);

  // What the Open menu got from the installed PsyNeuLink: the Library, the
  // examples, and where each catalog lives. Fetched again after a source
  // switch in Settings, which replaces those files (#1253).
  const refreshPnlCatalogs = () => {
    fetch("/api/library-models")
      .then((r) => r.json())
      .then((data) => setLibraryModels(data.models || []))
      .catch(() => {});
    fetch("/api/psyneulink-examples")
      .then((r) => r.json())
      .then((data) => setPnlExamples(data.models || []))
      .catch(() => {});
    fetch("/api/catalog-sources")
      .then((r) => r.json())
      .then((data) => setCatalogSources(data || {}))
      .catch(() => {});
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(
    () =>
      onPnlSourceChanged(() => {
        pnlBeforeSwitchRef.current = catalogSourcesRef.current.pnl;
        setSwitchNoteArmed(true);
        refreshPnlCatalogs();
        // The marks belonged to the old source's examples (#175).
        pnlStatusFetched.current = false;
        setPnlStatus({});
        // #422: model files in the new source that share a name, named once.
        void checkNameClashes((m) => addNotification("warning", m, { key: "pnl-name-clashes" }));
      }),
    [],
  );
  // #422: and the PsyNeuLink this page started with.
  useEffect(() => {
    void checkNameClashes((m) => addNotification("warning", m, { key: "pnl-name-clashes" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // And whenever the menu opens (#1395): the announcement above can come
  // while the server is restarting, and a failed fetch kept the old install's
  // label and paths until the window was reloaded. The Library header and its
  // tooltip only show with the menu open, so this is when they need to be right.
  useEffect(() => {
    if (dropdownOpen) causedBy(OPEN_MENU_OPENED, refreshPnlCatalogs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropdownOpen]);
  // Settings rewrites the recent paths when the project folder moves (#1295).
  useEffect(() => {
    const refresh = () => setRecentPaths(getRecentPaths());
    window.addEventListener(RECENT_PATHS_CHANGED, refresh);
    return () => window.removeEventListener(RECENT_PATHS_CHANGED, refresh);
  }, []);

  const refreshUserModels = () => {
    fetch("/api/models")
      .then((r) => r.json())
      .then((data) => setUserModels(data.models || []))
      .catch(() => {});
  };

  // Save a copy as… closes the same ways, but not while it is saving.
  useDismiss(saveAsOpen && !exporting, () => setSaveAsOpen(false));

  // Leave reference-model reorder mode whenever the catalogs close.
  useEffect(() => {
    if (!dropdownOpen || !catalogsShown) {
      setReorderReference(false);
      setRefDragIndex(null);
    }
  }, [dropdownOpen, catalogsShown]);

  // Ask for the live examples' load marks only once their section is
  // actually on show (#843/#839, #175). To answer, the server loads every
  // example in the model runner, which can take a while; asking as soon
  // as the menu opened spun the wheel through the first Open of every launch,
  // for marks under a folded heading. So: the menu is open, the section is
  // shown and unfolded — whether it was already unfolded when the menu opened
  // or the user unfolds it now — and once per source. The server keeps the
  // answer on disk, so a later launch has it at once.
  const examplesOnShow = dropdownOpen && catalogsShown && sectionVisible("examples") && !isSectionCollapsed("examples");
  useEffect(() => {
    if (!examplesOnShow || pnlStatusFetched.current || pnlExamples.length === 0) return;
    pnlStatusFetched.current = true;
    causedBy(pnlStatusCause.current, () => fetch("/api/psyneulink-examples/status"))
      .then((r) => r.json())
      .then((data) => setPnlStatus(data.status || {}))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examplesOnShow, pnlExamples.length]);

  const moveReference = (from: number, to: number) => {
    setReferenceModels((prev) => {
      if (from === to || from < 0 || to < 0 || from >= prev.length || to >= prev.length) {
        return prev;
      }
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      persistReferenceOrder(next.map((m) => m.name));
      return next;
    });
  };

  // Suggest a filename for Save As based on current file
  const suggestSaveAsName = useCallback(() => {
    const currentPath = useModelStore.getState().filePath;
    if (!currentPath) return "";
    const basename = currentPath.split("/").pop() || "";
    const name = basename.replace(/\.py$/, "");
    // If the file is already in the models dir, suggest _copy
    if (currentPath.includes("/models/")) {
      return name + "_copy.py";
    }
    return name + ".py";
  }, []);

  const openSaveAs = useCallback(() => {
    setSaveAsOpen(true);
    setSaveAsFormat("py");
    setExporting(false);
    setSaveAsName(suggestSaveAsName());
    setSaveAsDir("");
  }, [suggestSaveAsName]);

  // The code editor's banner for a permanently protected model points here
  // (#1346): its way out is a copy.
  useEffect(() => {
    window.addEventListener(SAVE_COPY_EVENT, openSaveAs);
    return () => window.removeEventListener(SAVE_COPY_EVENT, openSaveAs);
  }, [openSaveAs]);

  // GraphStructureConditions don't yet serialize to MDF (PsyNeuLink#7); warn
  // before an MDF copy that the backend will likely reject.
  const gscTypesInModel = useMemo(() => {
    const types = new Set<string>();
    for (const gsc of gscConditions) types.add(gsc.type);
    return Array.from(types).sort();
  }, [gscConditions]);

  // Nested Compositions don't survive PsyNeuLink's MDF round-trip (#82): the
  // inner Composition serializes as an opaque node, boundary projections are
  // dropped, and re-import crashes. Warn before an MDF copy.
  const nestedCompsInModel = useMemo(
    () => compositionOptions.filter((o) => o.nested).map((o) => o.label),
    [compositionOptions]
  );

  // The other known MDF round-trip gaps (#83 shared components, #84 2D
  // projection variables, #85 conditions that don't survive, #87 random
  // noise) need the live Composition, so the backend checks them when the
  // dialog is about to write MDF.
  const [mdfGaps, setMdfGaps] = useState<MdfGap[]>([]);
  const wantsMdf = saveAsOpen && !!getFormatById(saveAsFormat)?.mdfBased;
  useEffect(() => {
    if (!wantsMdf || !filePath) {
      setMdfGaps([]);
      return;
    }
    let cancelled = false;
    fetch("/api/model/mdf-gaps", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ file_path: filePath }),
    })
      .then((r) => (r.ok ? r.json() : { gaps: [] }))
      .then((data) => { if (!cancelled) setMdfGaps(Array.isArray(data.gaps) ? data.gaps : []); })
      .catch(() => { if (!cancelled) setMdfGaps([]); });
    return () => { cancelled = true; };
  }, [wantsMdf, filePath]);

  const handleSave = useCallback(() => {
    if (!filePath || source === savedSource) return;
    window.dispatchEvent(new CustomEvent("psyneuview:save"));
  }, [filePath, source, savedSource]);

  // Guard against silently discarding unsaved edits when switching models (#345).
  const confirmDiscard = useCallback(() => {
    const s = useModelStore.getState();
    if (!s.filePath || s.source === s.savedSource) return true;
    // Already answered: the learner chose not to save these (#172).
    if (discardIsApproved()) return true;
    return window.confirm(
      "You have unsaved changes that will be lost. Load anyway?"
    );
  }, []);

  const { setStatus, clearStatus } = useStatusStore();

  // A walkthrough in progress gets a say before its model is replaced (#172).
  // The Open menu draws above dialogs, so it closes when the question comes up.
  const tutorialQuestion = useTutorialChoice((s) => s.pending);
  useEffect(() => {
    if (tutorialQuestion) setDropdownOpen(false);
  }, [tutorialQuestion]);

  // Open a local .pnlproject bundle in place (#348): the backend extracts it
  // to a working dir and reports the origin, so Save re-zips back into it.
  const openBundle = async (bundlePath: string, ticket = beginModelOpen()) => {
    setDropdownOpen(false);
    clearNotifications();
    const fileName = bundlePath.split("/").pop() || bundlePath;
    setStatus(`Opening bundle: ${fileName}…`, { opening: true });
    // #401: nothing new opened; marked over the graph, with Try again.
    const failedOpen = (why: unknown, errorId?: string | null) => reportFailedOpen(fileName, why, () => void loadFromPath(bundlePath), errorId);
    try {
      const resp = await fetch("/api/model/open-project", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bundle_path: bundlePath, ...modelViewOptions() }), // #428
      });
      // #386: a newer open was asked for while this one was out.
      if (!isNewestModelOpen(ticket)) return;
      if (!resp.ok) {
        const detail = await errorDetail(resp);
        failedOpen(detail, resp.headers.get(ERROR_ID_HEADER));
        return;
      }
      const data = await resp.json();
      if (!isNewestModelOpen(ticket)) return;
      setFilePath(data.file_path);
      setSource(data.source);
      setBundleOrigin(bundlePath);
      setCurrentDemo(null);
      setPristineSource(null);
      loadModelFromServer(data.model, data.layout, data.labels, data.bundle, data.sidecars);
      useModelStore.setState({ starImportConverted: false });
      addRecentPath(bundlePath);
      setRecentPaths(getRecentPaths());
      if (data.model?.error) {
        addNotification("error", `Model error: ${data.model.error}`);
      }
      addNotification("success", `Opened ${fileName}`);
    } catch (e) {
      if (isNewestModelOpen(ticket)) failedOpen(e);
    } finally {
      if (isNewestModelOpen(ticket)) clearStatus();
    }
  };

  /**
   * Load a model from a path.
   *
   * `fresh` (default true) marks this as an explicit *Open* — the next load
   * re-derives Auto/Custom from the model's layout sidecar, so re-opening a
   * model you already have open still restores its curated layout (#906).
   *
   * The three view-mode / composition switches that re-load the *current* file
   * pass `fresh: false`: those must keep the layout mode the user is working
   * in rather than snapping it back to the sidecar's.
   *
   * Defaulting to true is deliberate. The first cut of #906 set the flag at
   * each Open call site instead, and missed one — the Open-from-path modal —
   * which is the flow most likely to be used for a deliberate re-open.
   */
  const loadFromPath = async (path: string, { fresh = true }: { fresh?: boolean } = {}) => {
    if (fresh && !(await guardOpen({ kind: "path", path }))) return;
    if (!confirmDiscard()) return;
    // #386: the newest open wins; an answer to an older one is dropped.
    const ticket = beginModelOpen();
    if (path.endsWith(".pnlproject")) {
      if (fresh) useModelStore.getState().markFreshOpen(); // #906
      await openBundle(path, ticket);
      return;
    }
    // #721: re-loading the already-open file (a view-mode or composition switch)
    // is not a fresh "open" — don't re-pop the standardized-format prompt or the
    // "Loaded" toast each time.
    const isReload = path === filePath;
    setDropdownOpen(false);
    clearNotifications();
    const fileName = path.split("/").pop() || path;
    const t0 = performance.now();
    setStatus(`Loading model: ${fileName}…`, { opening: true });
    // #401: nothing new opened; marked over the graph, with Try again.
    const failedOpen = (why: unknown, errorId?: string | null) => reportFailedOpen(fileName, why, () => void loadFromPath(path, { fresh }), errorId);
    try {
      const resp = await fetch("/api/model/load", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // #717: carry the active view mode so a reload keeps Flatten / PyTorch.
        body: JSON.stringify({
          file_path: path,
          flat: useGraphSettings.getState().flat,
          pytorch: useGraphSettings.getState().pytorch,
        ...showGraphLoadRequest(),
        }),
      });
      const t1 = performance.now();
      if (!isNewestModelOpen(ticket)) return;
      if (!resp.ok) {
        // Nothing was opened, so the open model stays, and the error says so
        // (#386). Not marked fresh yet: its layout mode and undo history stay.
        const detail = await errorDetail(resp);
        failedOpen(detail, resp.headers.get(ERROR_ID_HEADER));
        return;
      }
      const data = await resp.json();
      const t2 = performance.now();
      if (!isNewestModelOpen(ticket)) return;
      // #906: marked only once there is a model to open; a failed open leaves
      // the one on screen as it was.
      if (fresh) useModelStore.getState().markFreshOpen();
      useModelIdentityStore.getState().note(data.identity); // #422
      // #422: a working copy from before each source had its own folder opens
      // where it is now; Recent follows it.
      const opened: string = data.file_path ?? path;
      // #524: an open (not a reload of the same file) asks about an updated reference layout.
      if (!isReload) useLayoutUpdateStore.getState().noteOpen(opened, data.layoutUpdate);
      if (opened !== path) removeRecentPath(path);
      setFilePath(opened);
      setSource(data.source);
      setStatus(`Building graph for ${fileName}…`);
      loadModelFromServer(data.model, data.layout, data.labels, data.bundle, data.sidecars);
      if (data.starImportConverted) {
        useModelStore.setState({ starImportConverted: true });
        addNotification("info", "Auto-converted: from psyneulink import * → import psyneulink as pnl");
      } else {
        useModelStore.setState({ starImportConverted: false });
      }
      const t3 = performance.now();
      logLoadPerf({
        label: fileName,
        t0,
        apiDoneAt: t1,
        parseDoneAt: t2,
        buildDoneAt: t3,
        backend: data.timings,
      });
      addRecentPath(opened);
      setRecentPaths(getRecentPaths());

      // If this working copy was derived from a demo (#40), restore the
      // "Reset to Demo" affordance by re-arming currentDemo + pristineSource
      // from the sidecar pointer the backend stamped at reset time.
      const origin = data.layout?.demo_origin;
      if (origin && demos.some((d) => d.name === origin)) {
        try {
          const pr = await fetch(
            `/api/demos/pristine?name=${encodeURIComponent(origin)}`,
          );
          if (pr.ok && isNewestModelOpen(ticket)) {
            const prData = await pr.json();
            setCurrentDemo(origin);
            setPristineSource(prData.source);
          }
        } catch {
          // Tolerate failure — Reset to Demo just won't surface this session.
        }
      }

      // #879: model.warnings (version mismatch) and model.notices (#848
      // module-level driver) are now surfaced persistently in the Model
      // Diagnostics bar (see loadModelFromServer), not as transient toasts that
      // flash for 2s and can't be reviewed. Errors still toast — they're
      // actionable and shouldn't be missed.
      if (data.model?.error) {
        addNotification("error", `Model error: ${data.model.error}`);
      }

      if (!isReload) addNotification("success", `Loaded ${path.split("/").pop()}`);

      // #848: don't auto-prompt "Convert to standardized format" on load —
      // accommodate models (incl. verbatim PsyNeuLink examples) as-is. Conversion
      // stays available opt-in via the Inspector's "Convert to Standard Format".
    } catch (e) {
      if (isNewestModelOpen(ticket)) failedOpen(e);
    } finally {
      if (isNewestModelOpen(ticket)) clearStatus();
    }
  };

  const loadDemo = async (demo: DemoModel, { byTutorial = false }: { byTutorial?: boolean } = {}) => {
    if (!byTutorial && !(await guardOpen({ kind: "catalog", label: demo.title, file: demo.pristine_path }))) return;
    // #172: a walkthrough opens its own fresh copy. Starting over discards the
    // last one's edits without asking: that is what starting over is.
    const tutorial = tutorialCopyFor(demo.title);
    if (!(byTutorial && isTutorialCopy(useModelStore.getState().filePath)) && !confirmDiscard()) return;
    if (tutorial) applyTutorialViewModes(getWalkthrough(tutorial)); // #428: its own view
    setDropdownOpen(false);
    clearNotifications();
    setStatus(`Loading demo: ${demo.title}…`, { opening: true });
    // #401: nothing new opened; marked over the graph, with Try again.
    const failedOpen = (why: unknown, errorId?: string | null) => reportFailedOpen(demo.title, why, () => void loadDemo(demo, { byTutorial }), errorId);
    const t0 = performance.now();
    const ticket = beginModelOpen(); // #386
    try {
      const resp = await fetch("/api/demos/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // #428: opened in the view the menu shows, as every open is.
        body: JSON.stringify({
          ...(tutorial ? { demo_name: demo.name, tutorial } : { demo_name: demo.name }),
          ...modelViewOptions(),
        }),
      });
      const apiDoneAt = performance.now();
      if (!isNewestModelOpen(ticket)) return;
      if (!resp.ok) {
        const detail = await errorDetail(resp);
        failedOpen(detail, resp.headers.get(ERROR_ID_HEADER));
        return;
      }
      const data = await resp.json();
      const parseDoneAt = performance.now();
      if (!isNewestModelOpen(ticket)) return;
      useModelIdentityStore.getState().note(data.identity); // #422
      // Use the working path the backend actually wrote to; fall back to the
      // pristine-derived guess only for older backends that don't return it.
      const workingPath =
        data.file_path ?? demo.pristine_path.replace("/demos/", "/");
      noteModelOrigin(workingPath, { kind: "demo", section: "demos" });
      setFilePath(workingPath);
      if (tutorial) noteTutorialModel(workingPath, { copy: true, source: data.source });
      useLayoutStore.getState().showPanelsForOpen(); // #215: also when re-opening the same demo
      setSource(data.source);
      loadModelFromServer(data.model, data.layout, data.labels, data.bundle, data.sidecars);
      logLoadPerf({
        label: demo.title,
        t0,
        apiDoneAt,
        parseDoneAt,
        buildDoneAt: performance.now(),
        backend: data.timings,
      });
      setCurrentDemo(demo.name);
      setPristineSource(data.source);
      addRecentPath(workingPath);
      setRecentPaths(getRecentPaths());
      addNotification("success", `Loaded demo: ${demo.title}`);
    } catch (e) {
      if (isNewestModelOpen(ticket)) failedOpen(e);
    } finally {
      if (isNewestModelOpen(ticket)) clearStatus();
    }
  };

  // #1224: let a walkthrough open the model it was written for, through the
  // same loaders (and unsaved-changes prompt) a click in this menu uses. "Is it
  // open" goes by file name, so a working copy opened by path counts too.
  useEffect(() => {
    const baseName = (p: string | null | undefined) => (p ? p.split("/").pop() : null);
    const find = (label: string) => ({
      rm: referenceModels.find((r) => r.title === label),
      demo: demos.find((d) => d.title === label),
    });
    useCatalogOpener.getState().register({
      isOpen: (label) => {
        const { rm, demo } = find(label);
        const open = baseName(useModelStore.getState().filePath);
        const want = baseName(rm?.pristine_path ?? demo?.pristine_path);
        return !!open && !!want && open === want;
      },
      sectionOf: (label) => {
        const { rm, demo } = find(label);
        return rm ? "references" : demo ? "demos" : null;
      },
      open: async (label) => {
        const { rm, demo } = find(label);
        if (rm) await loadReference(rm, { byTutorial: true });
        else if (demo) await loadDemo(demo, { byTutorial: true });
        else return false;
        return useCatalogOpener.getState().isOpen?.(label) ?? false;
      },
      // #172: back to a walkthrough's model, through the same Open.
      openPath: (path) => loadFromPath(path),
      // #172: the view modes changed back after a walkthrough; same file, same layout.
      reloadView: async () => {
        const path = useModelStore.getState().filePath;
        if (path) await loadFromPath(path, { fresh: false });
      },
      // #172: a bundled model as it shipped, so replacing it loses nothing.
      isUntouched: () => {
        const { source } = useModelStore.getState();
        return (!!currentDemo && source === pristineSource) || (!!currentReference && !referenceEdited);
      },
      // Both lists, not either: when demos answered first, a walkthrough
      // written for a reference model (Stroop) looked it up too early, found
      // nothing, and said its model "didn't open".
      ready: bundledListsSettled >= 2 && (referenceModels.length > 0 || demos.length > 0),
    });
  });

  const startNewModel = async () => {
    setDropdownOpen(false);
    if (!(await guardOpen({ kind: "newModel" }))) return;
    // It replaces the open model, so it asks like every other open does
    // (MacApp#110); a running walkthrough's own copy is its to replace.
    if (!walkthroughMayReplace(useModelStore.getState().filePath) && !confirmDiscard()) return;
    // #704: suggest new_model_N, the first not used in the folder it is
    // saved to, pre-selected so Enter takes it; checked as you type.
    let taken: string[] = [];
    let suggested = "new_model_1";
    try {
      const r = await fetch("/api/models/new-model-name");
      if (r.ok) {
        const d = await r.json();
        taken = Array.isArray(d.taken) ? d.taken : [];
        suggested = typeof d.suggested === "string" ? d.suggested : suggestNewModelName(taken);
      }
    } catch { /* suggest new_model_1; the save still refuses a name in use */ }
    setPromptState({
      title: "New model",
      message: "Name for new model:",
      placeholder: "my_model",
      defaultValue: suggested,
      validate: (name) => newModelNameProblem(name, taken),
      // #704: blank, unless the walkthrough step teaching this is written
      // around the two-node starter.
      choice: { legend: "Start from:", options: NEW_MODEL_STARTERS, initial: newModelStarter() },
      onSubmit: async (varName, choice) => {
        setPromptState(null);
        const starter: NewModelStarter = choice === "pathway" ? "pathway" : "blank";
        const ticket = beginModelOpen(); // #386
        try {
          // Fetch PNL version for the template header
          let pnlVer = "unknown";
          try {
            const vr = await fetch("/api/pnl-version");
            if (vr.ok) { const vd = await vr.json(); pnlVer = vd.version || "unknown"; }
          } catch { /* use default */ }

          const resp = await fetch("/api/models/save-as", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              source: newModelSource(varName, pnlVer, starter),
              file_name: `${varName}.py`,
              ...modelViewOptions(), // #428
            }),
          });
          if (!resp.ok) {
            const detail = await errorDetail(resp);
            addNotification("error", `Failed: ${detail}`);
            return;
          }
          const data = await resp.json();
          if (!isNewestModelOpen(ticket)) return; // #386: a newer open since
          setFilePath(data.file_path);
          // #172: the model a walkthrough step had the learner create is its model.
          noteNewModel(data.file_path);
          setSource(data.source);
          loadModelFromServer(data.model);
          setCurrentDemo(null);
          setPristineSource(null);
          addNotification("success", `Created new model: ${varName}.py`);
        } catch (e) {
          addNotification("error", `Failed to create model: ${e}`);
        }
      },
    });
  };

  // #172: a window opened to show something else while a walkthrough carries
  // on in the first. Once only, and off the address so a reload doesn't repeat it.
  const windowRequestDone = useRef(false);
  const catalogSettled = bundledListsSettled >= 2;
  useEffect(() => {
    if (windowRequestDone.current || !catalogSettled) return;
    windowRequestDone.current = true;
    const request = windowRequest(window.location.search);
    if (!request) return;
    window.history.replaceState(null, "", window.location.pathname);
    if (request.path) void loadFromPath(request.path);
    else if (request.model) void useCatalogOpener.getState().open?.(request.model);
    else if (request.newModel) void startNewModel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalogSettled]);

  const resetCurrentDemo = async () => {
    if (!currentDemo) return;
    const demo = demos.find((d) => d.name === currentDemo);
    if (demo) await loadDemo(demo);
  };

  // #1236: whether the open reference model is an edited working copy, so it
  // can be put back to the bundled version (backend's restore_pristine).
  const [referenceEdited, setReferenceEdited] = useState(false);

  const loadReference = async (
    rm: ReferenceModel,
    { restore = false, byTutorial = false }: { restore?: boolean; byTutorial?: boolean } = {},
  ) => {
    if (!restore && !byTutorial && !(await guardOpen({ kind: "catalog", label: rm.title, file: rm.pristine_path }))) return;
    // #172: a walkthrough opens its own fresh copy (see loadDemo).
    // Reset on the tutorial's own copy resets that copy, not the shared one.
    const tutorial =
      restore && !isTutorialCopy(useModelStore.getState().filePath) ? null : tutorialCopyFor(rm.title);
    if (restore) {
      if (!window.confirm(`Put ${rm.title} back to the bundled version? Your edits to it will be lost.`)) return;
    } else if (!(byTutorial && isTutorialCopy(useModelStore.getState().filePath)) && !confirmDiscard()) return;
    if (tutorial) applyTutorialViewModes(getWalkthrough(tutorial)); // #428: its own view
    setDropdownOpen(false);
    clearNotifications();
    setStatus(`Loading reference model: ${rm.title}…`, { opening: true });
    // #401: nothing new opened; marked over the graph, with Try again.
    const failedOpen = (why: unknown, errorId?: string | null) => reportFailedOpen(rm.title, why, () => void loadReference(rm, { restore, byTutorial }), errorId);
    const t0 = performance.now();
    const ticket = beginModelOpen(); // #386
    try {
      const resp = await fetch("/api/reference-models/load", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // #428: opened in the view the menu shows, as every open is. Left out,
        // the model came back nested under "Nested (all compositions)".
        body: JSON.stringify({
          ...(tutorial ? { name: rm.name, tutorial } : { name: rm.name, restore_pristine: restore }),
          ...modelViewOptions(),
        }),
      });
      const apiDoneAt = performance.now();
      if (!isNewestModelOpen(ticket)) return;
      if (!resp.ok) {
        const detail = await errorDetail(resp);
        failedOpen(detail, resp.headers.get(ERROR_ID_HEADER));
        return;
      }
      const data = await resp.json();
      const parseDoneAt = performance.now();
      if (!isNewestModelOpen(ticket)) return;
      useModelIdentityStore.getState().note(data.identity); // #422
      // Use the working path the backend actually wrote to; fall back to the
      // pristine-derived guess only for older backends that don't return it
      // (the guess is wrong when the working dir is isolated, e.g. in CI).
      const workingPath =
        data.file_path ?? rm.pristine_path.replace("/reference_models/", "/");
      noteModelOrigin(workingPath, { kind: "reference", section: "references" });
      useLayoutUpdateStore.getState().noteOpen(workingPath, data.layoutUpdate); // #524
      setFilePath(workingPath);
      if (tutorial) noteTutorialModel(workingPath, { copy: true, source: data.source });
      // setFilePath cleared currentReference; re-arm it so the Open dropdown
      // marks this reference as loaded (#830). Must come after setFilePath.
      setCurrentReference(rm.name);
      setSource(data.source);
      // #906: re-opening the same reference must re-pick Auto/Custom from its
      // (curated) sidecar, not keep a stale mode from a prior open.
      useModelStore.getState().markFreshOpen();
      useLayoutStore.getState().showPanelsForOpen(); // #215: also when re-opening the same model
      loadModelFromServer(data.model, data.layout, data.labels, data.bundle, data.sidecars);
      logLoadPerf({
        label: rm.title,
        t0,
        apiDoneAt,
        parseDoneAt,
        buildDoneAt: performance.now(),
        backend: data.timings,
      });
      // #1010: reopening no longer overwrites an edited working copy, so say
      // which one you got. Silently loading your edited version while the menu
      // says "reference model" is the same class of confusion as the reverse
      // used to be — the difference is now visible rather than implied.
      setReferenceEdited(!!data.workingCopy?.diverged);
      if (data.workingCopy?.diverged) {
        addNotification(
          "info",
          `Loaded your edited copy of ${rm.title} — your changes were kept. The bundled version is unchanged.`,
          8000,
        );
      } else if (data.workingCopy?.restored) {
        addNotification("info", `Restored ${rm.title} to the bundled version.`, 6000);
      }
      setCurrentDemo(null);
      setPristineSource(null);
      addRecentPath(workingPath);
      setRecentPaths(getRecentPaths());
      addNotification("success", `Loaded reference model: ${rm.title}`);
    } catch (e) {
      if (isNewestModelOpen(ticket)) failedOpen(e);
    } finally {
      if (isNewestModelOpen(ticket)) clearStatus();
    }
  };

  // Load a live PsyNeuLink example (#843): the backend copies the *current*
  // source file into a working dir before loading, so the open reflects the
  // live source yet edits never mutate the PsyNeuLink source clone.
  const loadPnlExample = async (m: LibraryModel, { restore = false }: { restore?: boolean } = {}) => {
    if (restore) {
      // #1010 for examples (#422): putting it back is asked for, never inferred.
      if (!window.confirm(`Put ${m.title} back to PsyNeuLink's version? Your edits to it will be lost.`)) return;
    } else {
      if (!(await guardOpen({ kind: "file", name: m.title }))) return;
      if (!confirmDiscard()) return;
    }
    setDropdownOpen(false);
    clearNotifications();
    setStatus(`Loading PsyNeuLink example: ${m.title}…`, { opening: true });
    // #401: nothing new opened; marked over the graph, with Try again.
    const failedOpen = (why: unknown, errorId?: string | null) => reportFailedOpen(m.title, why, () => void loadPnlExample(m), errorId);
    const t0 = performance.now();
    const ticket = beginModelOpen(); // #386
    try {
      const resp = await fetch("/api/psyneulink-examples/load", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: m.name, ...(restore ? { restore_pristine: true } : {}), ...modelViewOptions() }), // #422, #428
      });
      const apiDoneAt = performance.now();
      if (!isNewestModelOpen(ticket)) return;
      if (!resp.ok) {
        const detail = await errorDetail(resp);
        failedOpen(detail, resp.headers.get(ERROR_ID_HEADER));
        return;
      }
      const data = await resp.json();
      const parseDoneAt = performance.now();
      if (!isNewestModelOpen(ticket)) return;
      useModelIdentityStore.getState().note(data.identity); // #422
      noteModelOrigin(data.file_path ?? m.path, { kind: "example", section: "examples" });
      setFilePath(data.file_path ?? m.path);
      // setFilePath clears currentReference; re-arm it so the Open dropdown marks
      // this live example as loaded (#830/#834). Must come after setFilePath.
      setCurrentReference(m.name);
      setSource(data.source);
      useModelStore.getState().markFreshOpen(); // #906
      useLayoutStore.getState().showPanelsForOpen(); // #215: also when re-opening the same model
      loadModelFromServer(data.model, data.layout, data.labels, data.bundle, data.sidecars);
      logLoadPerf({
        label: m.title,
        t0,
        apiDoneAt,
        parseDoneAt,
        buildDoneAt: performance.now(),
        backend: data.timings,
      });
      // #1010 for examples (#422): an edited copy is kept, and said so; the
      // toolbar's Reset to Original puts it back.
      setReferenceEdited(!!data.workingCopy?.diverged);
      if (data.workingCopy?.diverged) {
        addNotification(
          "info",
          `Loaded your edited copy of ${m.title} — your changes were kept. PsyNeuLink's version is unchanged.`,
          8000,
        );
      } else if (data.workingCopy?.restored) {
        addNotification("info", `Restored ${m.title} to PsyNeuLink's version.`, 6000);
      }
      setCurrentDemo(null);
      setPristineSource(null);
      addRecentPath(data.file_path ?? m.path);
      setRecentPaths(getRecentPaths());
      addNotification("success", `Loaded PsyNeuLink example: ${m.title}`);
    } catch (e) {
      if (isNewestModelOpen(ticket)) failedOpen(e);
    } finally {
      if (isNewestModelOpen(ticket)) clearStatus();
    }
  };

  const handleLoadCustom = async () => {
    setDropdownOpen(false);
    // In the Mac app, ask the OS for the path (#347); typed-path prompt is
    // the plain-web fallback — WKWebView file inputs can't expose real paths.
    // The same panel, filtered to model files; it takes a typed path too (#641).
    if (usesNativePanel()) {
      const path = await pickModelPathNatively();
      if (!path) return;
      setCurrentDemo(null);
      setPristineSource(null);
      loadFromPath(path);
      return;
    }
    // Plain web: browse the backend's model dirs (#618). The modal keeps a
    // typed-path field for manual entry / paths outside the configured roots.
    setFileBrowserOpen(true);
  };

  // Save a GitHub-fetched (repo, ref, path, content) into the user's models
  // dir under a derived name, retrying with _1, _2, … on collision (mirrors the
  // MDF-import strategy). Then load it like any other local file.
  const handleGithubFileLoaded = async (file: {
    repo: string;
    ref: string;
    path: string;
    content: string;
  }) => {
    if (!(await guardOpen({ kind: "file", name: file.path.split("/").pop() ?? file.path }))) return;
    if (!confirmDiscard()) return;
    setGithubLoaderOpen(false);
    clearNotifications();
    const basename = file.path.split("/").pop() || "github_file.py";
    const stem = basename.replace(/\.py$/, "") || "github_file";
    setStatus(`Loading ${basename} from ${file.repo}@${file.ref}…`, { opening: true });
    const ticket = beginModelOpen(); // #386
    try {
      let attempt = 0;
      let saved: { file_path: string; source: string; model: any } | null = null;
      while (attempt < 50 && !saved) {
        const name = attempt === 0 ? `${stem}.py` : `${stem}_${attempt}.py`;
        const resp = await fetch("/api/models/save-as", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ source: file.content, file_name: name, ...modelViewOptions() }), // #428
        });
        if (resp.ok) {
          saved = await resp.json();
          break;
        }
        if (resp.status === 409) {
          attempt += 1;
          continue;
        }
        const err = await resp.json().catch(() => ({}));
        addNotification("error", `Failed to save GitHub file: ${err.detail ?? resp.statusText}`);
        return;
      }
      if (!saved) {
        addNotification("error", `Couldn't find an unused filename for ${stem}.py`);
        return;
      }
      // #386: saved, but a newer open was asked for since; it stays in the list.
      if (!isNewestModelOpen(ticket)) {
        refreshUserModels();
        return;
      }
      setCurrentDemo(null);
      setPristineSource(null);
      setFilePath(saved.file_path);
      setSource(saved.source);
      loadModelFromServer(saved.model);
      addRecentPath(saved.file_path);
      setRecentPaths(getRecentPaths());
      refreshUserModels();
      if (saved.model?.error) {
        addNotification("error", `Model error: ${saved.model.error}`);
      }
      addNotification(
        "success",
        `Loaded ${file.path} from ${file.repo}@${file.ref}`,
      );
    } catch (e) {
      addNotification("error", `Failed to load GitHub file: ${e}`);
    } finally {
      if (isNewestModelOpen(ticket)) clearStatus();
    }
  };

  // Save extracted pytest content to the user models dir with _1/_2/…
  // collision handling, then load it like any other local file (mirrors
  // handleGithubFileLoaded). The suggested_filename already encodes the
  // source stem + qualified name so the listing stays readable.
  const handleDevTestExtracted = async (extracted: ExtractedTest) => {
    setDevTestsOpen(false);
    clearNotifications();
    const baseName = extracted.suggested_filename;
    const stem = baseName.replace(/\.py$/, "") || "extracted_test";
    setStatus(`Extracting ${extracted.qualified_name}…`, { opening: true });
    const ticket = beginModelOpen(); // #386
    try {
      let attempt = 0;
      let saved: { file_path: string; source: string; model: any } | null = null;
      while (attempt < 50 && !saved) {
        const name = attempt === 0 ? `${stem}.py` : `${stem}_${attempt}.py`;
        const resp = await fetch("/api/models/save-as", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            source: extracted.content,
            file_name: name,
            // Extracted pytest tests need their .run/.learn calls to
            // actually execute (#273); the default save-as path patches
            // those to no-ops, which would surface as "NoneType is not
            // iterable" on any test that consumes its own results.
            developer_mode: true,
            ...modelViewOptions(), // #428
          }),
        });
        if (resp.ok) {
          saved = await resp.json();
          break;
        }
        if (resp.status === 409) {
          attempt += 1;
          continue;
        }
        const err = await resp.json().catch(() => ({}));
        addNotification("error", `Failed to save extracted test: ${err.detail ?? resp.statusText}`);
        return;
      }
      if (!saved) {
        addNotification("error", `Couldn't find an unused filename for ${stem}.py`);
        return;
      }
      // #386: saved, but a newer open was asked for since; it stays in the list.
      if (!isNewestModelOpen(ticket)) {
        refreshUserModels();
        return;
      }
      setCurrentDemo(null);
      setPristineSource(null);
      setFilePath(saved.file_path);
      setSource(saved.source);
      loadModelFromServer(saved.model);
      addRecentPath(saved.file_path);
      setRecentPaths(getRecentPaths());
      refreshUserModels();
      if (saved.model?.error) {
        addNotification("error", `Model error: ${saved.model.error}`);
      }
      addNotification(
        "success",
        `Loaded ${extracted.qualified_name} (${saved.file_path.split("/").pop()})`,
      );
    } catch (e) {
      addNotification("error", `Failed to load extracted test: ${e}`);
    } finally {
      if (isNewestModelOpen(ticket)) clearStatus();
    }
  };

  // Importing a .py / .pnlproject was drag-and-drop only, with nothing in the
  // UI to say so (#1068). Mirrors the MDF import pattern below.
  const importFileInputRef = useRef<HTMLInputElement>(null);

  const handleImportModelClick = () => {
    setDropdownOpen(false);
    importFileInputRef.current?.click();
  };

  const handleImportModelSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    // Reset so the same file can be picked again later.
    e.target.value = "";
    await importModelFiles(files, "choose");
  };

  const mdfFileInputRef = useRef<HTMLInputElement>(null);

  const handleImportMdfClick = () => {
    setDropdownOpen(false);
    mdfFileInputRef.current?.click();
  };

  const handleMdfFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset so the same file can be picked again later.
    e.target.value = "";
    if (!file) return;
    if (!(await guardOpen({ kind: "file", name: file.name }))) return;

    clearNotifications();
    setStatus(`Importing MDF: ${file.name}…`, { opening: true });
    const ticket = beginModelOpen(); // #386
    try {
      const formData = new FormData();
      formData.append("file", file);
      appendModelView(formData); // #428
      const resp = await fetch("/api/model/import-mdf", {
        method: "POST",
        body: formData,
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "Import failed" }));
        addNotification("error", `MDF import failed: ${err.detail}`);
        return;
      }
      const data = await resp.json();
      // Imported, but a newer open was asked for since: it is in the list, not on screen.
      if (!isNewestModelOpen(ticket)) {
        refreshUserModels();
        return;
      }
      setCurrentDemo(null);
      setPristineSource(null);
      setFilePath(data.file_path);
      setSource(data.source);
      loadModelFromServer(data.model, data.layout, data.labels, data.bundle, data.sidecars);
      addRecentPath(data.file_path);
      setRecentPaths(getRecentPaths());
      refreshUserModels();
      for (const w of (data.warnings || [])) {
        addNotification("warning", w);
      }
      addNotification(
        "success",
        `Imported MDF: ${data.projectName || file.name} → ${(data.file_path || "").split("/").pop()}`
      );
    } catch (err) {
      addNotification("error", `MDF import failed: ${err}`);
    } finally {
      if (isNewestModelOpen(ticket)) clearStatus();
    }
  };

  const handleSaveAs = async (overwrite = false) => {
    if (!saveAsName.trim()) return;
    const currentSource = useModelStore.getState().source;
    const { setStatus, clearStatus } = useStatusStore.getState();
    setStatus("Saving model…");
    try {
      const resp = await fetch("/api/models/save-as", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: currentSource,
          file_name: saveAsName.trim(),
          directory: saveAsDir || defaultSaveDir || null,
          overwrite,
          // #1244: the copy takes this model's layout, labels and index.
          source_path: filePath || null,
          ...modelViewOptions(), // #428
        }),
      });
      if (!resp.ok) {
        // Name collision (#301): offer an explicit overwrite instead of failing.
        // The backend names what is there — the .py, or a layout or labels
        // file the copy would replace (#1244) — so the question says so.
        if (resp.status === 409 && !overwrite) {
          clearStatus();
          const err = await resp.json().catch(() => ({ detail: `"${saveAsName.trim()}" already exists` }));
          if (window.confirm(`${err.detail}. Overwrite?`)) {
            return handleSaveAs(true);
          }
          return;
        }
        const detail = await errorDetail(resp);
        addNotification("error", `Save failed: ${detail}`);
        return;
      }
      const data = await resp.json();
      const newPath = data.file_path;
      recordActivity("model", `Saved as ${newPath}`, { path: newPath, saveAs: true });
      // A walkthrough using the file follows it to the copy (#172).
      followSavedCopy(useModelStore.getState().filePath, newPath);
      // Saving is not opening: a blank screen stays blank (#215).
      setFilePath(newPath, { keepPanels: true });
      setSource(data.source);
      // The copy opens with its own sidecars — copies of this model's (#1244).
      loadModelFromServer(data.model, data.layout, data.labels, data.bundle, data.sidecars);
      setCurrentDemo(null);
      setPristineSource(null);
      addRecentPath(newPath);
      setRecentPaths(getRecentPaths());
      refreshUserModels();
      addNotification("success", `Saved as ${saveAsName.trim()}`);
      setSaveAsOpen(false);
      setSaveAsName("");
    } catch (e) {
      addNotification("error", `Save failed: ${e}`);
    } finally {
      clearStatus();
    }
  };

  // Where the backend lives decides how the destinations are worded, so the
  // dialog needs it before it can describe the choice honestly.
  useEffect(() => {
    if (!saveAsOpen || deploymentMode !== undefined) return;
    let cancelled = false;
    fetch("/api/settings/info")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled) return;
        // Absent on older backends — leave undefined and use neutral wording.
        if (d?.deployment?.mode) setDeploymentMode(d.deployment.mode);
      })
      .catch(() => {
        /* Non-fatal: the dialog still works, just with neutral wording. */
      });
    return () => { cancelled = true; };
  }, [saveAsOpen, deploymentMode]);

  // Default the destination to whichever is less surprising: on a remote
  // deployment that is a download, because "save" there puts the file
  // somewhere the user cannot reach.
  useEffect(() => {
    if (deploymentMode === "container" || deploymentMode === "hosted") {
      setSaveAsDest("download");
    }
  }, [deploymentMode]);

  // Download a copy. Never changes the active file — unlike saving one.
  const runDownload = async (fmt: string) => {
    const format = getFormatById(fmt);
    if (!format || !filePath) return;
    const fname = format.buildFilename(filePath);
    setExporting(true);
    try {
      // `.py` needs no round trip: the editor buffer is already here, and
      // downloading it matches what saving `.py` writes.
      if (!format.downloadEndpoint) {
        // A copy starts unprotected (#1346), as a copy saved to a folder does.
        const source = stripProtectionLine(useModelStore.getState().source);
        const out = await exportAndTell("the copy", fname, source, "text/x-python");
        // Cancel and a failure leave the dialog, to try again. An app too old
        // to save closes it: the notice with the way out is behind it.
        if (out && out.status !== "canceled") setSaveAsOpen(false);
        return;
      }
      const resp = await fetch(format.downloadEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file_path: filePath, ...(format.extraBody || {}) }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: resp.statusText }));
        addNotification("error", `Download failed: ${err.detail}`);
        return;
      }
      const out = await exportAndTell("the copy", fname, format.id === "pnlproject" ? await resp.blob() : await resp.text(), resp.headers.get("content-type") ?? undefined);
      if (out && out.status !== "canceled") setSaveAsOpen(false);
    } catch (e) {
      addNotification("error", `Download failed: ${e}`);
    } finally {
      setExporting(false);
    }
  };

  // Write a copy on the server in any format (#1067). Only `.py` becomes the
  // active file; saving a bundle or MDF is an artefact, not a working file.
  const runServerSave = async (fmt: string) => {
    const format = getFormatById(fmt);
    if (!format || !filePath) return;
    if (fmt === "py") return handleSaveAs();
    setExporting(true);
    try {
      const resp = await fetch("/api/model/save-copy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          file_path: filePath,
          fmt,
          file_name: saveAsName.trim() || format.buildFilename(filePath),
          directory: saveAsDir || defaultSaveDir || null,
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: resp.statusText }));
        addNotification("error", `Save failed: ${err.detail}`);
        return;
      }
      const data = await resp.json();
      recordActivity("model", `Saved a copy as ${fmt}: ${data.file_path}`, { path: data.file_path, format: fmt });
      addNotification("success", `Saved ${data.file_path}`);
      setSaveAsOpen(false);
    } catch (e) {
      addNotification("error", `Save failed: ${e}`);
    } finally {
      setExporting(false);
    }
  };

  // Versions ▸ Open as a copy… (#722) opens the copy here, the same open as
  // Open Recent. A ref, so the listener always calls this render's loader.
  const loadFromPathRef = useRef(loadFromPath);
  loadFromPathRef.current = loadFromPath;
  useEffect(() => {
    const onOpen = (e: Event) => {
      const path = (e as CustomEvent<{ path: string }>).detail?.path;
      if (path) {
        setCurrentDemo(null);
        setPristineSource(null);
        void loadFromPathRef.current(path);
      }
    };
    window.addEventListener(OPEN_PATH_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_PATH_EVENT, onOpen);
  }, []);

  // Versions (#722) are off on the shared hosted PsyNeuView.
  const versionsAvailable = useCheckpointsStore((s) => s.available);
  // The diary (#616), off there too.
  const diaryAvailable = useDiaryStore((s) => s.available);
  const diaryActive = useDiaryStore((s) => s.active);
  const stopDiary = () =>
    void useDiaryStore
      .getState()
      .stop()
      .then(() => useDiaryStore.getState().openPanel())
      .catch((e) => addNotification("error", `Couldn't stop the diary: ${e instanceof Error ? e.message : e}`));

  // The demo or reference model's own copy, changed: File offers to put it back.
  const demoEdited = !!(currentDemo && pristineSource && source !== pristineSource);
  const referenceResettable = !!(currentReference && referenceEdited);
  const resetReference = () => {
    const rm = referenceModels.find((r) => r.name === currentReference);
    if (rm) {
      void loadReference(rm, { restore: true });
      return;
    }
    // A PsyNeuLink example's edited copy, too (#422).
    const ex = pnlExamples.find((e) => e.name === currentReference);
    if (ex) void loadPnlExample(ex, { restore: true });
  };

  // The Mac app's native File menu: the same rows, from the same state, run
  // the same way (PsyNeuView-MacApp#110).
  const macKeys = useMacMenuKeys();
  const unsavedName = filePath && source !== savedSource ? filePath.split("/").pop() || filePath : null;
  useMacMenuSurroundings(unsavedName);
  useMacMenuCommand(MAC_MENU_COMMANDS.newModel, { enabled: true }, () => void startNewModel());
  useMacMenuCommand(MAC_MENU_COMMANDS.openFromPath, { enabled: true }, () => void handleLoadCustom());
  useMacMenuCommand(MAC_MENU_COMMANDS.openCatalogs, { enabled: true }, () => {
    setDropdownOpen(true);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid="file-menu-open"]')?.click()),
    );
  });
  useMacMenuCommand(MAC_MENU_COMMANDS.openRecent, { enabled: recentPaths.length > 0 }, (path) => {
    if (!path || !getRecentPaths().includes(path)) return;
    setCurrentDemo(null);
    setPristineSource(null);
    void loadFromPath(path);
  });
  useEffect(() => {
    setMacMenuPart({
      recent: recentPaths.map((path) => ({
        which: path,
        title: path.split("/").pop() || path,
        detail: path.split("/").slice(-3, -1).join("/"),
      })),
    });
  }, [recentPaths]);
  useMacMenuCommand(MAC_MENU_COMMANDS.importModel, { enabled: true }, handleImportModelClick);
  useMacMenuCommand(MAC_MENU_COMMANDS.importMdf, { enabled: true }, handleImportMdfClick);
  useMacMenuCommand(MAC_MENU_COMMANDS.importGithub, { enabled: true }, () => setGithubLoaderOpen(true));
  useMacMenuCommand(MAC_MENU_COMMANDS.developerTests, developerMode ? { enabled: true } : null, () => setDevTestsOpen(true));
  useMacMenuCommand(MAC_MENU_COMMANDS.save, { enabled: !!unsavedName, keys: macKeys("model.save") }, handleSave);
  useMacMenuCommand(MAC_MENU_COMMANDS.saveCopy, { enabled: !!filePath }, openSaveAs);
  useMacMenuCommand(MAC_MENU_COMMANDS.saveVersion, { enabled: !!filePath && versionsAvailable }, () =>
    useCheckpointsStore.getState().setSaveVersionOpen(true),
  );
  useMacMenuCommand(MAC_MENU_COMMANDS.versions, { enabled: !!filePath && versionsAvailable }, () =>
    useCheckpointsStore.getState().openVersions(),
  );
  // Start or Stop, as the page's one row: whichever isn't offered is null.
  useMacMenuCommand(MAC_MENU_COMMANDS.diaryStart, diaryActive ? null : { enabled: diaryAvailable }, () =>
    useDiaryStore.getState().setStartOpen(true),
  );
  useMacMenuCommand(MAC_MENU_COMMANDS.diaryStop, diaryActive ? { enabled: true } : null, stopDiary);
  useMacMenuCommand(MAC_MENU_COMMANDS.diary, { enabled: diaryAvailable }, () => useDiaryStore.getState().openPanel());
  useMacMenuCommand(
    MAC_MENU_COMMANDS.resetModel,
    demoEdited
      ? { enabled: true, title: "Reset This Demo Model" }
      : referenceResettable
        ? { enabled: true, title: "Reset This Reference Model" }
        : null,
    () => (demoEdited ? void resetCurrentDemo() : resetReference()),
  );
  const lock = useLockModel();
  useMacMenuCommand(
    MAC_MENU_COMMANDS.lockModel,
    !lock
      ? { enabled: false }
      : lock.permanent
        ? { enabled: false, title: "Protected Permanently by Its File" }
        : { enabled: true, title: lock.locked ? "Unlock This Model" : "Lock This Model (View Only)" },
    () => lock && !lock.permanent && void lock.choose(),
  );
  const watchingPaused = useSyncStore((s) => s.paused);
  useMacMenuCommand(MAC_MENU_COMMANDS.pauseWatching, { enabled: !!filePath, checked: !!filePath && watchingPaused }, () =>
    useSyncStore.getState().setPaused(!useSyncStore.getState().paused),
  );

  // Show Save button (#722): Automatic hides it while autosave is on.
  const saveButton = saveButtonState(
    useSaveButtonStore((s) => s.mode),
    useAutosaveStore((s) => s.enabled),
  );

  // Group user models by folder
  const modelsByFolder = userModels.reduce<Record<string, UserModel[]>>((acc, m) => {
    const key = m.folder || "";
    if (!acc[key]) acc[key] = [];
    acc[key].push(m);
    return acc;
  }, {});

  return (
    <div
      data-testid="app-toolbar"
      // Where a pressed button is, in the activity log (#177, utils/clickLog.ts).
      data-pnv-where="Toolbar"
      role="toolbar"
      aria-label="Main toolbar"
      // #6: no control breaks onto two lines (index.css); when the row is
      // full, whole controls move to a second row instead.
      className="app-toolbar"
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 8,
        padding: "8px 16px",
        borderBottom: "1px solid var(--pnv-border-faint)",
        background: "var(--pnv-surface-muted)",
        position: "relative",
      }}
    >
      {/* The app menu (#729): the name is a menu, as in every Mac app. */}
      <AppMenu />

      {/* Settings (gear icon) — opens sectioned settings panel (#119). Next to
          the name, where nothing a model adds to the toolbar can push it off
          the edge; the Mac app's ⌘, opens it too (#1279). Not in the Layout menu
          as well: one obvious way in (#109). */}
      <button
        onClick={() => openSettingsAt(null)}
        data-testid="settings-button"
        style={{
          fontSize: "var(--pnv-fs-14)",
          padding: "2px 8px",
          border: "1px solid var(--pnv-border)",
          borderRadius: 4,
          background: "var(--pnv-surface)",
          color: "var(--pnv-text-secondary)",
          cursor: "pointer",
          lineHeight: 1,
          flexShrink: 0,
          // #109: as tall as its neighbours (Layout ▾, Open ▾), the glyph
          // keeping its size: the toolbar's controls stand level.
          alignSelf: "stretch",
        }}
        data-tip="Settings"
        aria-label="Settings"
      >
        ⚙
      </button>

      {/* Developer mode, visible whenever it is on (#1291). */}
      <DeveloperModeIndicator />

      {/* The diary's Recording pill (#616), beside the app's name like the
          Developer badge: a mode that is on, always in sight, never under a
          notice (they stack at the top right). It comes only with Start and
          goes only with Stop; Pause and Resume keep its width. */}
      <DiaryRecordingPill />

      <div ref={dropdownRef} style={{ position: "relative" }}>
        <button
          {...fileMenu.triggerProps}
          // Stable handle for the entry point to every model: specs and guided
          // walkthroughs both start here. It was "Open ▾" until the File menu
          // took the Open menu in (#712); the test id stayed, so "File ▾" is
          // free to be reworded too.
          data-testid="open-menu"
          // A walkthrough step inside the menu reopens it only while this says
          // it is closed (#170), so it never clicks the menu shut.
          data-tip="New, open, import and save models"
          style={menuTriggerStyle(dropdownOpen)}
        >
          File {"▾"}
        </button>

        {dropdownOpen && (
          <div
            role="menu"
            aria-label="File"
            data-testid="open-menu-list"
            data-pnv-menu="File"
            onKeyDown={fileMenu.onMenuKeyDown}
            style={{
              position: "absolute",
              top: "calc(100% + 4px)",
              left: 0,
              minWidth: 250,
              ...MENU_PANEL_STYLE,
            }}
          >
            <SubmenuScope gutter>
            <MenuItem
              label="New Model…"
              testId="open-menu-new-model"
              tone="primary"
              tip="Start a new model file in My Project Folder"
              onSelect={() => void startNewModel()}
            />
            <MenuItem
              label="Open from path…"
              testId="open-menu-open-from-path"
              tip="Open any PsyNeuLink .py file on this computer by its path"
              onSelect={handleLoadCustom}
            />
            {/* The catalogs (#350, #1135): the Open menu's sections, in the
                user's order, folding as before, now one level in (#712). */}
            <Submenu
              id="open"
              label="Open"
              testId="file-menu-open"
              listTestId="file-menu-open-list"
              tip="Your project folder, the PsyNeuLink Library, and the other catalogs"
              panelClassName="open-menu-dropdown"
              panelStyle={{ padding: 0, minWidth: 380, maxWidth: 600, maxHeight: "min(500px, calc(100vh - 120px))", overflowY: "auto" }}
              onOpen={() => {
                recordActivity("menu", CATALOGS_OPENED);
                pnlStatusCause.current = CATALOGS_OPENED;
              }}
              onOpenChange={setCatalogsShown}
            >
            {switchNote && (
              <div
                data-testid="open-menu-source-switch-note"
                role="status"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  margin: "4px 8px 6px",
                  padding: "5px 8px",
                  fontSize: "var(--pnv-fs-11)",
                  color: "var(--pnv-primary-text-on-tint)",
                  background: "var(--pnv-primary-tint)",
                  border: "1px solid var(--pnv-primary-tint-border)",
                  borderRadius: 4,
                }}
              >
                <span style={{ flex: 1 }}>{switchNote}</span>
                <DialogCloseButton
                  onClick={() => setSwitchNote(null)}
                  label="Dismiss"
                  title="Dismiss"
                  color="var(--pnv-primary-text-on-tint)"
                  inline
                  testId="open-menu-source-switch-note-dismiss"
                />
              </div>
            )}

              {/* #1135: catalog sections in the order the user dragged them
                  into. A flex column so each wrapper can carry a CSS `order`.
                  Recent is not here — it belongs to the History zone (#350). */}
              <div style={{ display: "flex", flexDirection: "column" }}>
                <div style={{ order: sectionOrder.indexOf("references"), display: sectionVisible("references") ? undefined : "none" }}>

            {/* Reference models (#321 ego, #322 stroop) — distinguished
                quick-access set for testing and debugging. */}
            {referenceModels.length > 0 && (
              <>
                {renderSectionHeader("references", sectionLabel("references"), {
                  source: INCLUDED_SOURCE,
                  title: withPath(
                    "Known reference models kept handy for testing and debugging — your vendored, version-pinned copies",
                    catalogSources.references,
                  ),
                  style: { borderTop: "none", color: "var(--pnv-primary-text-on-tint)", background: "var(--pnv-primary-tint)" },
                  right:
                    referenceModels.length > 1 ? (
                      <button
                        onClick={() => setReorderReference((v) => !v)}
                        data-tip={reorderReference ? "Done reordering" : "Reorder reference models"}
                        aria-label={reorderReference ? "Done reordering" : "Reorder reference models"}
                        style={{
                          border: "none",
                          background: "none",
                          cursor: "pointer",
                          color: "var(--pnv-primary-text-on-tint)",
                          fontSize: "var(--pnv-fs-12)",
                          fontWeight: 700,
                          padding: "0 2px",
                          lineHeight: 1,
                        }}
                      >
                        {reorderReference ? "Done" : "⇅"}
                      </button>
                    ) : undefined,
                })}
                {!isSectionCollapsed("references") &&
                  referenceModels.map((rm, idx) => {
                  const isLoaded = !reorderReference && rm.name === currentReference;
                  return (
                  <button
                    key={rm.name}
                    onClick={() => {
                      if (!reorderReference) loadReference(rm);
                    }}
                    aria-current={isLoaded ? "true" : undefined}
                    data-catalog-label={rm.title}
                    draggable={reorderReference}
                    onDragStart={
                      reorderReference
                        ? (e) => {
                            setRefDragIndex(idx);
                            e.dataTransfer.effectAllowed = "move";
                          }
                        : undefined
                    }
                    onDragOver={reorderReference ? (e) => e.preventDefault() : undefined}
                    onDrop={
                      reorderReference
                        ? (e) => {
                            e.preventDefault();
                            if (refDragIndex !== null) moveReference(refDragIndex, idx);
                            setRefDragIndex(null);
                          }
                        : undefined
                    }
                    onDragEnd={reorderReference ? () => setRefDragIndex(null) : undefined}
                    style={{
                      ...itemStyle,
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      cursor: reorderReference ? "grab" : "pointer",
                      background:
                        reorderReference && refDragIndex === idx ? "var(--pnv-primary-tint)" : "none",
                    }}
                    data-tip={
                      reorderReference
                        ? "Drag to reorder"
                        : isLoaded
                          ? `Currently loaded — ${rm.pristine_path}`
                          : rm.pristine_path
                    }
                  >
                    {reorderReference && (
                      <span
                        aria-hidden="true"
                        style={{ color: "var(--pnv-text-faint)", userSelect: "none" }}
                      >
                        ⠿
                      </span>
                    )}
                    {isLoaded && (
                      <span
                        aria-hidden="true"
                        data-tip="Currently loaded"
                        style={{ color: "var(--pnv-primary)", fontWeight: 700, userSelect: "none" }}
                      >
                        ✓
                      </span>
                    )}
                    <span style={{ fontWeight: isLoaded ? 600 : undefined }}>{rm.title}</span>
                  </button>
                  );
                })}
              </>
            )}
                </div>
                <div style={{ order: sectionOrder.indexOf("demos"), display: sectionVisible("demos") ? undefined : "none" }}>

            {/* Demo models */}
            {renderSectionHeader("demos", sectionLabel("demos"), {
              source: INCLUDED_SOURCE,
              style: referenceModels.length > 0 ? {} : { borderTop: "none" },
              title: withPath(
                "Built-in demo models bundled with PsyNeuView",
                catalogSources.demos,
              ),
            })}
            {!isSectionCollapsed("demos") && (
              <>
                {demos.length === 0 && (
                  <div style={{ padding: "8px 12px", fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-faint)" }}>No demos found</div>
                )}
                {/* #543: the examples in models/custom, which ship with the
                    app, come after the demos under their own heading, listed
                    here wherever the models folder is. */}
                {demos.map((demo, i) => {
                  const example = demo.group === "examples";
                  const firstExample = example && demos[i - 1]?.group !== "examples";
                  return (
                    <Fragment key={demo.name}>
                      {firstExample && (
                        <div
                          data-testid="open-menu-examples-heading"
                          data-tip="Example models that ship with PsyNeuView (its models/custom folder). They open as your own copy."
                          style={{ padding: "6px 12px 2px", fontSize: "var(--pnv-fs-11)", color: "var(--pnv-text-faint)" }}
                        >
                          Examples
                        </div>
                      )}
                      <button
                        data-catalog-label={demo.title}
                        data-testid={example ? `open-menu-example-${demo.name}` : undefined}
                        onClick={() => loadDemo(demo)}
                        style={itemStyle}
                        data-tip={example ? `${demo.title}: an example that ships with PsyNeuView (models/custom). Opens as your own copy.` : undefined}
                      >
                        {demo.title}
                      </button>
                    </Fragment>
                  );
                })}
              </>
            )}
                </div>
                <div style={{ order: sectionOrder.indexOf("library"), display: sectionVisible("library") ? undefined : "none" }}>

            {/* PsyNeuLink library models (#20) */}
            {libraryModels.length > 0 && (
              <>
                {renderSectionHeader("library", "PsyNeuLink Library", {
                  source: pnlSectionSource,
                  title:
                    withPath(
                      "Read-only models shipped inside the installed PsyNeuLink package (moves with the PsyNeuLink version)",
                      catalogSources.library,
                    ) + gitSuffix(catalogSources.pnlGit),
                })}
                {!isSectionCollapsed("library") &&
                  libraryModels.map((m) => (
                    <button
                      key={m.name}
                      onClick={() => {
                        setCurrentDemo(null);
                        setPristineSource(null);
                        loadFromPath(m.path);
                      }}
                      style={itemStyle}
                      data-tip={m.path}
                    >
                      {m.title}
                    </button>
                  ))}
              </>
            )}
                </div>
                <div style={{ order: sectionOrder.indexOf("examples"), display: sectionVisible("examples") ? undefined : "none" }}>

            {/* PsyNeuLink examples — live from the active source's Scripts/ (#843) */}
            {pnlExamples.length > 0 && (
              <>
                {renderSectionHeader("examples", sectionLabel("examples"), {
                  source: pnlSectionSource,
                  title:
                    withPath(
                      "PsyNeuLink's own example models, read live from the active source's Scripts/Examples — not copied",
                      catalogSources.examples,
                    ) + gitSuffix(catalogSources.pnlGit),
                })}
                {!isSectionCollapsed("examples") &&
                  pnlExamples.map((m) => {
                  const isLoaded = m.name === currentReference;
                  const status = pnlStatus[m.name];
                  return (
                    <button
                      key={m.name}
                      onClick={() => loadPnlExample(m)}
                      style={{
                        ...itemStyle,
                        background: isLoaded ? "var(--pnv-primary-tint)" : undefined,
                        display: "flex",
                        alignItems: "center",
                      }}
                      data-tip={isLoaded ? `Currently loaded — ${m.path}` : m.path}
                      aria-current={isLoaded ? "true" : undefined}
                    >
                      {isLoaded && (
                        <span
                          aria-hidden="true"
                          data-tip="Currently loaded"
                          style={{ color: "var(--pnv-primary)", fontWeight: 700, marginRight: 6, userSelect: "none" }}
                        >
                          ✓
                        </span>
                      )}
                      <span style={{ fontWeight: isLoaded ? 600 : undefined }}>{m.title}</span>
                      {status && (
                        <span
                          data-tip={
                            status.load !== "ok"
                              ? `Fails to load: ${status.error ?? "error"}`
                              : `Loads (${status.nodes} nodes)`
                          }
                          style={{
                            marginLeft: "auto",
                            paddingLeft: 8,
                            fontSize: "var(--pnv-fs-11)",
                            fontWeight: 600,
                            color: status.load !== "ok" ? "var(--pnv-danger)" : "var(--pnv-success)",
                            userSelect: "none",
                          }}
                        >
                          {status.load !== "ok" ? "fails" : "loads"}
                        </span>
                      )}
                    </button>
                  );
                })}
              </>
            )}
                </div>
                <div style={{ order: sectionOrder.indexOf("myModels"), display: sectionVisible("myModels") ? undefined : "none" }}>

            {/* My Project Folder (#1229) */}
            {renderSectionHeader("myModels", SECTION_LABELS.myModels, {
              source: abbreviateHome(projectFolder?.path || catalogSources.myModels || defaultSaveDir),
              title: withPath("Models you've saved", catalogSources.myModels || defaultSaveDir),
            })}
            {!isSectionCollapsed("myModels") && (
              <>
            {userModels.length === 0 && (
              <div style={{ padding: "8px 12px", fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-faint)" }}>
                No models yet — use Save As to create one
              </div>
            )}
            {Object.entries(modelsByFolder).map(([folder, models]) => {
              const isRoot = !folder;
              const isExpanded = isRoot || expandedFolders.has(folder);
              return (
                <div key={folder || "__root__"}>
                  {!isRoot && (
                    <button
                      onClick={() => toggleFolder(folder)}
                      aria-expanded={isExpanded}
                      data-testid="open-menu-folder-toggle"
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        width: "100%",
                        textAlign: "left",
                        padding: "4px 12px 2px",
                        border: "none",
                        background: "none",
                        cursor: "pointer",
                        fontSize: "var(--pnv-fs-11)",
                        color: "var(--pnv-text-muted)",
                        fontWeight: 600,
                      }}
                      data-tip={isExpanded ? "Collapse folder" : "Expand folder"}
                    >
                      <DisclosureArrow open={isExpanded} small />
                      <span>{folder}/</span>
                      <span style={{ marginLeft: "auto", fontSize: "var(--pnv-fs-10)", color: "var(--pnv-text-faint)", fontWeight: 400 }}>
                        {models.length}
                      </span>
                    </button>
                  )}
                  {isExpanded && models.map((m) => (
                    <button
                      key={m.path}
                      onClick={() => {
                        setCurrentDemo(null);
                        setPristineSource(null);
                        loadFromPath(m.path);
                      }}
                      style={{ ...itemStyle, paddingLeft: isRoot ? 12 : 28 }}
                      data-tip={m.path}
                    >
                      {m.title}
                      <span style={{ fontSize: "var(--pnv-fs-10)", color: "var(--pnv-text-faint)", marginLeft: 8 }}>{m.name}.py</span>
                    </button>
                  ))}
                </div>
              );
            })}
              </>
            )}
                </div>
                {/* The user's own catalogs (#1229), each a section like the rest. */}
                {catalogs.map((c) => {
                  const sid = catalogSectionId(c.id);
                  return (
                    <div key={sid} style={{ order: sectionOrder.indexOf(sid) }}>
                      {renderSectionHeader(sid, c.name, { source: abbreviateHome(c.path), title: withPath(c.name, c.path) })}
                      {!isSectionCollapsed(sid) && (
                        <>
                          {!c.exists && (
                            <div style={{ padding: "8px 12px", fontSize: "var(--pnv-fs-12)", color: "var(--pnv-danger)" }}>
                              Folder not found: {c.path}
                            </div>
                          )}
                          {c.exists && c.models.length === 0 && (
                            <div style={{ padding: "8px 12px", fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-faint)" }}>
                              No models in this folder
                            </div>
                          )}
                          {c.models.map((m) => (
                            <button
                              key={m.path}
                              onClick={() => {
                                setCurrentDemo(null);
                                setPristineSource(null);
                                loadFromPath(m.path);
                              }}
                              style={itemStyle}
                              data-tip={m.path}
                            >
                              {m.title}
                              <span style={{ fontSize: "var(--pnv-fs-10)", color: "var(--pnv-text-faint)", marginLeft: 8 }}>{m.relative}</span>
                            </button>
                          ))}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>

            </Submenu>
            <Submenu
              id="recent"
              label="Open Recent"
              testId="file-menu-recent"
              listTestId="file-menu-recent-list"
              tip="The models you opened last, newest first"
              panelStyle={{ maxWidth: 480 }}
            >
              {recentPaths.length === 0 ? (
                <MenuItem
                  label="No recent models"
                  testId="file-menu-recent-none"
                  disabledReason="Models you open are listed here"
                  onSelect={() => {}}
                />
              ) : (
                recentPaths.map((path) => (
                  <MenuItem
                    key={path}
                    testId="file-menu-recent-item"
                    tip={abbreviateHome(path)}
                    onSelect={() => {
                      setCurrentDemo(null);
                      setPristineSource(null);
                      loadFromPath(path);
                    }}
                    label={
                      <>
                        {path.split("/").pop()}
                        <span style={{ fontSize: "var(--pnv-fs-10)", color: "var(--pnv-text-faint)", marginLeft: 8 }}>
                          {path.split("/").slice(-3, -1).join("/")}
                        </span>
                      </>
                    }
                  />
                ))
              )}
            </Submenu>
            <MenuSeparator />
            <Submenu id="import" label="Import" testId="file-menu-import" listTestId="file-menu-import-list">
              <MenuItem
                label="Model or project…"
                testId="file-menu-import-model"
                tip="Import a .py model or .pnlproject bundle from your computer (you can also drag one onto the window)"
                onSelect={handleImportModelClick}
              />
              <MenuItem
                label="MDF…"
                testId="file-menu-import-mdf"
                tip="Import a ModECI MDF file (.mdf.json, .mdf.yaml, or sniffed bare .json/.yaml)"
                onSelect={handleImportMdfClick}
              />
              <MenuItem
                label="From GitHub repo…"
                testId="file-menu-import-github"
                tip="Browse and load a .py file from a public GitHub repo (#258)"
                onSelect={() => { setDropdownOpen(false); setGithubLoaderOpen(true); }}
              />
            </Submenu>
            {developerMode && (
              <MenuItem
                testId="open-menu-dev-tests"
                tone="developer"
                tip="Browse PsyNeuLink pytest tests and open one as a standalone model (#274)"
                onSelect={() => { setDropdownOpen(false); setDevTestsOpen(true); }}
                label={
                  <>
                    Developer / Tests…
                    <DeveloperBadge />
                    {pnlSectionSource && (
                      <span
                        data-testid="open-menu-section-source"
                        style={{ marginLeft: 8, fontSize: "var(--pnv-fs-10)", color: "var(--pnv-text-faint)", fontWeight: 400 }}
                      >
                        {pnlSectionSource}
                      </span>
                    )}
                  </>
                }
              />
            )}
            <MenuSeparator />
            <MenuItem
              label="Save"
              keys={saveKeys}
              testId="file-menu-save"
              disabledReason={!filePath ? "No file loaded" : source === savedSource ? "No unsaved changes" : null}
              tip="Save changes to the current file"
              onSelect={() => {
                setDropdownOpen(false);
                handleSave();
              }}
            />
            <MenuItem
              label="Save a copy as…"
              testId="toolbar-save-copy"
              disabledReason={!filePath ? "No file loaded" : null}
              tip="Save a copy as .py, a .pnlproject bundle, or MDF"
              onSelect={() => {
                setDropdownOpen(false);
                openSaveAs();
              }}
            />
            {/* Checkpoints (#722): versions PsyNeuView keeps, never in the project folder. */}
            <MenuItem
              label="Save a version…"
              testId="file-menu-save-version"
              disabledReason={!filePath ? "No file loaded" : !versionsAvailable ? HOSTED_NOTE : null}
              tip="Keep the code in the editor as a named version (kept by PsyNeuView, not in your project folder)"
              onSelect={() => {
                setDropdownOpen(false);
                useCheckpointsStore.getState().setSaveVersionOpen(true);
              }}
            />
            <MenuItem
              label="Versions…"
              testId="file-menu-versions"
              disabledReason={!filePath ? "No file loaded" : !versionsAvailable ? HOSTED_NOTE : null}
              tip="Earlier versions of this model: compare one with the editor, restore it, or open it as a copy"
              onSelect={() => {
                setDropdownOpen(false);
                useCheckpointsStore.getState().openVersions();
              }}
            />
            {/* The diary (#616): off until a session is started. */}
            {diaryActive ? (
              <MenuItem
                label="Stop diary session"
                testId="file-menu-diary-stop"
                tip={`Stop recording "${diaryActive.title}". It stays on this computer, to export`}
                onSelect={() => {
                  setDropdownOpen(false);
                  stopDiary();
                }}
              />
            ) : (
              <MenuItem
                label="Start diary session…"
                testId="file-menu-diary-start"
                disabledReason={!diaryAvailable ? DIARY_HOSTED_NOTE : null}
                tip="Record the models you open, your saves with their code, runs, errors and notes, on this computer only"
                onSelect={() => {
                  setDropdownOpen(false);
                  useDiaryStore.getState().setStartOpen(true);
                }}
              />
            )}
            <MenuItem
              label="Diary…"
              testId="file-menu-diary"
              disabledReason={!diaryAvailable ? DIARY_HOSTED_NOTE : null}
              tip="The diary being recorded, with its note box, and earlier sessions to export"
              onSelect={() => {
                setDropdownOpen(false);
                useDiaryStore.getState().openPanel();
              }}
            />
            {demoEdited && (
              <MenuItem
                label="Reset this demo model"
                testId="demo-reset"
                tip="Reset this demo model to its original state"
                onSelect={() => {
                  setDropdownOpen(false);
                  void resetCurrentDemo();
                }}
              />
            )}
            {/* #1236: a reference model's edited copy can be put back. */}
            {referenceResettable && (
              <MenuItem
                label="Reset this reference model"
                testId="reference-reset"
                tip="Put this reference model back to the bundled version, discarding your edits to it"
                onSelect={() => {
                  setDropdownOpen(false);
                  resetReference();
                }}
              />
            )}
            {filePath && <MenuSeparator />}
            <LockModelMenuItem onDone={() => setDropdownOpen(false)} />
            <PauseWatchingMenuItem onDone={() => setDropdownOpen(false)} />
            </SubmenuScope>
          </div>
        )}
        <input
          ref={importFileInputRef}
          type="file"
          accept={IMPORT_ACCEPT_ATTR}
          onChange={handleImportModelSelected}
          style={{ display: "none" }}
        />
        <input
          ref={mdfFileInputRef}
          type="file"
          accept=".json,.yaml,.yml"
          onChange={handleMdfFileSelected}
          style={{ display: "none" }}
        />
      </div>

      <EditMenu />

      {/* View ▾: the Layout menu until #712. */}
      <LayoutMenu />

      <WalkthroughMenu />

      {/* One click each, as before the menus (#712): also in Edit and File. */}
      <UndoRedoButtons />
      {saveButton !== "gone" && (
      <button
        onClick={handleSave}
        data-testid="toolbar-save"
        disabled={!filePath || source === savedSource}
        style={{
          fontSize: "var(--pnv-fs-13)",
          padding: "4px 12px",
          cursor: !filePath || source === savedSource ? "default" : "pointer",
          background: !filePath || source === savedSource ? "var(--pnv-surface-sunken)" : "var(--pnv-surface)",
          border: "1px solid var(--pnv-border)",
          borderRadius: 4,
          color: !filePath || source === savedSource ? "var(--pnv-text-faint)" : "inherit",
        }}
        data-tip={
          !filePath
            ? "No file loaded"
            : source === savedSource
            ? "No unsaved changes"
            : `Save changes to the current file (${saveKeys})`
        }
      >
        Save
      </button>
      )}


      {/* Composition selector — lists top-level AND nested compositions (#426).
          Picking a nested one focuses it full-canvas (with breadcrumb to climb
          back out); picking a top-level one activates it and clears focus. */}
      {(compositionOptions.length > 1 || activeIsAutodiff) && (
        <select
          value={
            pytorchView
              ? "__pytorch__"
              : flatView
              ? "__flat__"
              : useModelStore.getState().focusedComposition ||
                useModelStore.getState().activeComposition ||
                ""
          }
          onChange={(e) => {
            const val = e.target.value;
            const gs = useGraphSettings.getState();
            // #215: picking what to look at on a blank screen brings the chosen panels.
            useLayoutStore.getState().showPanelsForOpen();
            if (val === "__flat__") {
              gs.setPytorch(false);
              gs.setFlat(true);
              // Same file, different view — keep the user's layout mode (#906).
              if (filePath) loadFromPath(filePath, { fresh: false });
              return;
            }
            if (val === "__pytorch__") {
              gs.setFlat(false);
              gs.setPytorch(true);
              if (filePath) loadFromPath(filePath, { fresh: false });
              return;
            }
            // A specific composition — leave the flattened views.
            gs.setFlat(false);
            gs.setPytorch(false);
            const opt = useModelStore
              .getState()
              .compositionOptions.find((o) => o.value === val);
            if (opt?.nested) {
              void focusComposition(val);
            } else {
              useModelStore.getState().setFocusedComposition(null);
              useModelStore.getState().setActiveComposition(val);
              if (filePath) loadFromPath(filePath, { fresh: false });
            }
          }}
          data-tip="View a composition — nested ones open in focus mode"
          aria-label="View a composition — nested ones open in focus mode"
          style={{
            fontSize: "var(--pnv-fs-12)",
            padding: "3px 6px",
            border: "1px solid var(--pnv-border)",
            borderRadius: 4,
          }}
        >
          <optgroup label="View">
            <option value="__flat__">Nested (all compositions)</option>
            {activeIsAutodiff && <option value="__pytorch__">PyTorch view</option>}
          </optgroup>
          <optgroup label="Composition">
          {compositionOptions.map((opt) => (
            <option key={`${opt.depth}:${opt.value}`} value={opt.value}>
              {"  ".repeat(opt.depth) + (opt.depth > 0 ? "↳ " : "") + opt.label}
            </option>
          ))}
          </optgroup>
        </select>
      )}

      {filePath && (
        <FilePathChip
          filePath={filePath}
          bundleOrigin={bundleOrigin}
          dirty={source !== savedSource}
        />
      )}

      {/* An app update is waiting (PsyNeuView-MacApp#6). Inside the Mac app
          only; renders nothing otherwise. */}
      <AppUpdateNotice />

      {/* Who else is on this instance (#1082). Renders nothing when alone or
          when presence can't be determined, which is every local run. */}
      <PresenceIndicator />

      {/* Help ▾ (#292): last, at the right-hand end, so it moves nothing else. */}
      <HelpMenu />

      <SettingsPanel
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        section={settingsSection}
      />

      {githubLoaderOpen && (
        <GithubFileLoaderModal
          onCancel={() => setGithubLoaderOpen(false)}
          onLoaded={handleGithubFileLoaded}
        />
      )}

      {devTestsOpen && (
        <DeveloperTestsModal
          onCancel={() => setDevTestsOpen(false)}
          onExtracted={handleDevTestExtracted}
        />
      )}

      {/* Save a copy as… modal — one gesture for .py / bundle / MDF (#351) */}
      {saveAsOpen && (() => {
        const format = getFormatById(saveAsFormat);
        const toServer = saveAsDest === "server";
        // Only a server-side .py takes a name from the user; everything else
        // derives one from the model, so there is nothing to require.
        const needsName = toServer && saveAsFormat === "py";
        const exportFilename = format ? format.buildFilename(filePath || "") : "";
        const showGscWarning = !!format?.mdfBased && gscTypesInModel.length > 0;
        const showNestedWarning = !!format?.mdfBased && nestedCompsInModel.length > 0;
        const saveDisabled = needsName ? !saveAsName.trim() : exporting;
        const dest = describeDestinations(deploymentMode, hasFileBridge());
        const onSave = () => (toServer ? runServerSave(saveAsFormat) : runDownload(saveAsFormat));
        return (
        <div
          style={{
            position: "fixed",
            inset: 0, bottom: DIALOG_SCRIM_BOTTOM,
            background: "var(--pnv-scrim)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 10000,
          }}
          onClick={() => { if (!exporting) setSaveAsOpen(false); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-copy-title"
            data-testid="save-copy-dialog"
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "var(--pnv-surface)",
              borderRadius: 12,
              maxWidth: 480,
              width: "90%",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              boxShadow: "var(--pnv-shadow-dialog)",
            }}
          >
            <DialogHeader title="Save a copy as…" titleId="save-copy-title" onClose={() => { if (!exporting) setSaveAsOpen(false); }} />
            <div style={{ padding: "16px 28px 24px" }}>

            <label style={{ display: "block", fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-secondary)", marginBottom: 4 }}>
              Where
            </label>
            <select
              value={saveAsDest}
              onChange={(e) => setSaveAsDest(e.target.value as SaveDestination)}
              disabled={exporting}
              style={{
                width: "100%",
                padding: "8px 12px",
                fontSize: "var(--pnv-fs-14)",
                border: "1px solid var(--pnv-border)",
                borderRadius: 6,
                background: "var(--pnv-surface)",
                boxSizing: "border-box",
                marginBottom: 6,
              }}
            >
              <option value="server">{dest.server.label}</option>
              <option value="download">{dest.download.label}</option>
            </select>
            <div style={{ fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-muted)", marginBottom: 16, lineHeight: 1.4 }}>
              {toServer ? dest.server.hint : dest.download.hint}
            </div>
            {copyStartsUnprotected && saveAsFormat === "py" && (
              <div data-testid="save-copy-unprotected-note" style={{ fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-muted)", marginTop: -8, marginBottom: 16, lineHeight: 1.4 }}>
                The copy starts unprotected: this model&rsquo;s &ldquo;# PsyNeuView: protected&rdquo; line stays with the original.
              </div>
            )}

            <label style={{ display: "block", fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-secondary)", marginBottom: 4 }}>
              Format
            </label>
            <select
              value={saveAsFormat}
              onChange={(e) => setSaveAsFormat(e.target.value)}
              disabled={exporting}
              style={{
                width: "100%",
                padding: "8px 12px",
                fontSize: "var(--pnv-fs-14)",
                border: "1px solid var(--pnv-border)",
                borderRadius: 6,
                background: "var(--pnv-surface)",
                boxSizing: "border-box",
                marginBottom: 16,
              }}
            >
              {SAVE_FORMATS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>

            {needsName ? (
              <>
                <div
                  style={{
                    fontSize: "var(--pnv-fs-12)",
                    color: "var(--pnv-text-hint)",
                    marginBottom: 12,
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                    Save to: {saveAsDir || defaultSaveDir}/
                    {saveAsName && !saveAsName.endsWith(".py") && (
                      <span style={{ color: "var(--pnv-text-faint)" }}> (.py will be added)</span>
                    )}
                  </span>
                  {hasFileBridge() && (
                    <Button
                      kind="small"
                      onClick={async () => {
                        const picked = await pickSavePath({
                          defaultName: saveAsName.trim() || "my_model.py",
                          extensions: ["py"],
                          message: "Choose where to save the model copy",
                          defaultDir: saveAsDir || defaultSaveDir || undefined,
                        });
                        if (!picked) return;
                        const cut = picked.lastIndexOf("/");
                        setSaveAsDir(picked.slice(0, cut));
                        setSaveAsName(picked.slice(cut + 1));
                      }}
                      style={{ flexShrink: 0 }}
                    >
                      Choose…
                    </Button>
                  )}
                </div>
                <input
                  autoFocus
                  value={saveAsName}
                  onChange={(e) => setSaveAsName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") handleSaveAs(); }}
                  placeholder="my_model.py"
                  style={{
                    width: "100%",
                    padding: "8px 12px",
                    fontSize: "var(--pnv-fs-14)",
                    border: "1px solid var(--pnv-border)",
                    borderRadius: 6,
                    marginBottom: 16,
                    boxSizing: "border-box",
                  }}
                />
              </>
            ) : (
              <>
                {format?.description && (
                  <div style={{ fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-muted)", marginBottom: 12, lineHeight: 1.4 }}>
                    {format.description}
                  </div>
                )}
                {showGscWarning && (
                  <div
                    style={{
                      marginBottom: 12,
                      padding: "10px 12px",
                      border: "1px solid var(--pnv-warning-border)",
                      background: "var(--pnv-warning-tint)",
                      borderRadius: 6,
                      fontSize: "var(--pnv-fs-12)",
                      color: "var(--pnv-warning-text-on-tint)",
                      lineHeight: 1.45,
                    }}
                    role="alert"
                  >
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>
                      MDF export will likely fail
                    </div>
                    <div>
                      This model uses{" "}
                      <span style={{ fontFamily: "var(--pnv-font-mono)" }}>GraphStructureCondition</span>{" "}
                      ({gscTypesInModel.join(", ")}). PsyNeuLink does not yet serialize
                      these to MDF — see{" "}
                      <a
                        href="https://github.com/jonhanke-nam/PsyNeuLink/issues/7"
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: "var(--pnv-primary-deep)" }}
                      >
                        jonhanke-nam/PsyNeuLink#7
                      </a>
                      . You can still attempt it; the backend will report a
                      "MDF support not yet implemented" error.
                    </div>
                  </div>
                )}
                {showNestedWarning && (
                  <div
                    style={{
                      marginBottom: 12,
                      padding: "10px 12px",
                      border: "1px solid var(--pnv-warning-border)",
                      background: "var(--pnv-warning-tint)",
                      borderRadius: 6,
                      fontSize: "var(--pnv-fs-12)",
                      color: "var(--pnv-warning-text-on-tint)",
                      lineHeight: 1.45,
                    }}
                    role="alert"
                  >
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>
                      MDF export will lose nested structure
                    </div>
                    <div>
                      This model contains nested Composition
                      {nestedCompsInModel.length > 1 ? "s" : ""} (
                      <span style={{ fontFamily: "var(--pnv-font-mono)" }}>
                        {nestedCompsInModel.join(", ")}
                      </span>
                      ). PsyNeuLink's MDF export does not yet support nesting —
                      the inner Composition is written as an opaque node, its
                      boundary projections are dropped, and the file cannot be
                      re-imported. See{" "}
                      <a
                        href="https://github.com/jonhanke-nam/PsyNeuLink/issues/3"
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: "var(--pnv-primary-deep)" }}
                      >
                        jonhanke-nam/PsyNeuLink#3
                      </a>
                      . You can still export, but the file will be incomplete.
                    </div>
                  </div>
                )}
                {!!format?.mdfBased && mdfGaps.map((gap) => {
                  const info = gap.severity === "info";
                  return (
                    <div
                      key={gap.issue}
                      data-testid={`mdf-gap-${gap.issue}`}
                      role={info ? "status" : "alert"}
                      style={{
                        marginBottom: 12,
                        padding: "10px 12px",
                        border: `1px solid ${info ? "var(--pnv-primary-tint-border)" : "var(--pnv-warning-border)"}`,
                        background: info ? "var(--pnv-primary-tint)" : "var(--pnv-warning-tint)",
                        borderRadius: 6,
                        fontSize: "var(--pnv-fs-12)",
                        color: info ? "var(--pnv-primary-text-on-tint)" : "var(--pnv-warning-text-on-tint)",
                        lineHeight: 1.45,
                      }}
                    >
                      <div style={{ fontWeight: 600, marginBottom: 4 }}>{gap.title}</div>
                      <div>
                        {gap.detail}
                        {gap.upstream && (
                          <>
                            {" "}See{" "}
                            <a href={gap.upstream} target="_blank" rel="noopener noreferrer" style={{ color: "var(--pnv-primary-deep)" }}>
                              {gap.upstream.replace(/^https:\/\/github\.com\/(.+)\/issues\/(\d+)$/, "$1#$2")}
                            </a>
                            .
                          </>
                        )}
                      </div>
                      <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                        {gap.items.map((item) => (
                          <li key={item} style={{ fontFamily: "var(--pnv-font-mono)" }}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
                <div style={{ fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-secondary)", marginBottom: 16 }}>
                  {toServer ? "Writes: " : "Downloads: "}
                  <span style={{ fontFamily: "var(--pnv-font-mono)", color: "var(--pnv-text)" }}>
                    {toServer ? `${saveAsDir || defaultSaveDir}/${exportFilename}` : exportFilename}
                  </span>
                </div>
              </>
            )}

            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <Button kind="secondary" onClick={() => setSaveAsOpen(false)} disabled={exporting}>
                Cancel
              </Button>
              <Button kind="primary" onClick={onSave} disabled={saveDisabled}>
                {exporting
                  ? (toServer ? "Saving…" : "Downloading…")
                  : (toServer ? "Save" : "Download")}
              </Button>
            </div>
            </div>
          </div>
        </div>
        );
      })()}

      {/* Conversion confirmation modal */}
      {/* Custom prompt modal (replaces browser prompt() for WKWebView compatibility) */}
      {promptState && (
        <PromptModal
          title={promptState.title}
          message={promptState.message}
          placeholder={promptState.placeholder}
          defaultValue={promptState.defaultValue}
          validate={promptState.validate}
          choice={promptState.choice}
          onSubmit={promptState.onSubmit}
          onCancel={() => setPromptState(null)}
        />
      )}

      {/* Plain-web "Open from path" file navigator (#618) */}
      {fileBrowserOpen && (
        <FileBrowserModal
          onSelect={(path) => {
            setFileBrowserOpen(false);
            setCurrentDemo(null);
            setPristineSource(null);
            loadFromPath(path);
          }}
          onCancel={() => setFileBrowserOpen(false)}
          onImport={(file) => {
            // A browser's picker gives the file, never its path (#641): it is
            // imported, as Import model or project… does.
            setFileBrowserOpen(false);
            void importModelFiles([file], "choose");
          }}
        />
      )}
    </div>
  );
}

// Model-identity chip (#504 Phase C; was the file-path chip from #344).
// Since #422 it shows which model is open as the menus name it — the menu
// label, the file name and where it came from — from the identity the server
// returns with every open (ModelTitle.tsx). The composition name is in the
// composition selector beside it. The full path is in the hover text and the
// model card.
/** The least width the model title keeps; below it the badges beside it give way (#422). */
const MIN_TITLE_WIDTH = 120;
/**
 * The title chip's starting width in the toolbar's row: the title in full,
 * between these bounds (#712). When the row is too narrow for that, the chip
 * moves to the second row whole, beside Help, instead of shortening the
 * title and cutting its badge mid-word while Help sits alone below. A long
 * title still shortens rather than wraps: the upper bound keeps #422's rule.
 * The badges take what the row has left, as before.
 */
const CHIP_BASIS_MIN = 160;
const CHIP_BASIS_MAX = 300;

function FilePathChip({
  filePath,
  bundleOrigin,
  dirty,
}: {
  filePath: string;
  bundleOrigin?: string | null;
  dirty: boolean;
}) {
  const showChangesSinceSave = useChangesSinceSaveStore((s) => s.show);
  const chipRef = useRef<HTMLSpanElement | null>(null);
  const titleRef = useRef<HTMLSpanElement | null>(null);
  const [available, setAvailable] = useState(0);

  // Which rule makes the model read only, if one does: asked once, here.
  useAskModelAccess(filePath);
  // The tags beside the name are off by default (#599); what needs attention
  // is there either way. The model card has the rest, and opens from the name
  // or from one of the attention marks.
  const tags = useModelTagsStore((s) => s.shown);
  const [cardOpen, setCardOpen] = useState(false);
  const toggleCard = () => setCardOpen((o) => !o);

  const badgesRef = useRef<HTMLSpanElement | null>(null);
  // The model's name wins the space (#522). The width the title needs in
  // full comes from ModelTitle. While the badges after it, in their full
  // words, would leave it less than that, they switch to their compact words
  // (badgeChip.ts); only then is the title shortened, to the chip's width less
  // the unsaved dot, the BUNDLE tag and the badges. Below MIN_TITLE_WIDTH the
  // badges give way (cut off at the right) rather than the label (#422).
  const [needs, setNeeds] = useState(0);
  const [compact, setCompact] = useState(false);
  // The badges' width in full words, as last seen: compact, they can't be measured.
  const fullWidth = useRef(0);
  const badgeCount = useRef(0);
  // The dot and the attention marks in full, with their gaps (#599).
  const [marksNeed, setMarksNeed] = useState(0);
  useLayoutEffect(() => {
    const chip = chipRef.current;
    if (!chip) return;
    const update = () => {
      // One came or went while they were compact: draw them in full once, to
      // know the width they ask for now.
      const shown = badgesRef.current?.childElementCount ?? 0;
      const changed = shown !== badgeCount.current;
      badgeCount.current = shown;
      if (changed && compact) {
        setCompact(false);
        return;
      }
      let others = 0;
      let count = 0;
      let badges = 0;
      for (const child of Array.from(chip.children)) {
        count += 1;
        if (child === titleRef.current) continue;
        if (child === badgesRef.current) badges = (child as HTMLElement).scrollWidth;
        else others += (child as HTMLElement).getBoundingClientRect().width;
      }
      const gaps = 6 * Math.max(0, count - 1);
      const room = chip.clientWidth - others - gaps;
      if (!compact) fullWidth.current = badges;
      setMarksNeed(Math.ceil(fullWidth.current > 0 ? others + fullWidth.current + gaps : 0));
      const want = needs > 0 && room - fullWidth.current < needs;
      if (want !== compact) setCompact(want);
      // Until the compact words are drawn, the room they leave is a guess:
      // the title is fitted again once they are.
      setAvailable(Math.max(MIN_TITLE_WIDTH, Math.floor(room - (want === compact ? badges : 0))));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(chip);
    for (const child of Array.from(chip.children)) if (child !== titleRef.current) ro.observe(child);
    if (badgesRef.current) for (const b of Array.from(badgesRef.current.children)) ro.observe(b);
    return () => ro.disconnect();
  });

  return (
    <span
      ref={chipRef}
      data-testid="model-name"
      style={{
        fontSize: "var(--pnv-fs-12)",
        color: "var(--pnv-text-hint)",
        display: "flex",
        alignItems: "center",
        gap: 6,
        // A fixed height, the title's two lines (badgeChip.ts): never taller
        // than the toolbar's row, whatever the fonts (#522).
        boxSizing: "border-box",
        height: TITLE_BLOCK_HEIGHT,
        // A bounded starting width (#422, #712): the title in full, at most
        // CHIP_BASIS_MAX, so a long label shortens rather than pushing the
        // chip onto a new row, while a row too narrow for a short title moves
        // the chip down whole. The chip grows into the free space and the
        // title fits what it gets.
        // The badges count too (#729): with the PsyNeuView ▾ menu the row is
        // a little fuller, and a basis of the title alone let a short title
        // stay up and be shortened to make room for its badges, where it
        // should move down whole.
        // What needs attention is never cut off (#599): while there are marks,
        // the chip asks for them and the title's least width, whatever the
        // upper bound, and moves down whole where the row hasn't that room.
        flex: `1 1 ${Math.max(
          Math.min(CHIP_BASIS_MAX, Math.max(CHIP_BASIS_MIN, needs + (needs > 0 ? fullWidth.current : 0))),
          !tags && marksNeed > 0 ? MIN_TITLE_WIDTH + marksNeed : 0,
        )}px`,
        minWidth: 0,
      }}
    >
      {dirty && (
        // A real button: clicking the dot shows what the unsaved changes are,
        // against the file on disk (#1348).
        <button
          type="button"
          data-testid="unsaved-dot"
          onClick={showChangesSinceSave}
          style={{
            color: "var(--pnv-unsaved)", fontSize: "var(--pnv-fs-14)", lineHeight: 1, flexShrink: 0,
            background: "none", border: "none", cursor: "pointer",
            // 24 px to press (#599), in the room the dot had: the margins take
            // back what the button gained, short of its neighbors.
            width: 24, height: 24, padding: 0, margin: "0 -4px",
          }}
          data-tip="Unsaved changes: click to see them"
          aria-label="Unsaved changes: click to see them"
        >
          ●
        </button>
      )}
      {tags && bundleOrigin && (
        <span
          style={{
            flexShrink: 0,
            fontSize: "var(--pnv-fs-10)",
            fontWeight: 700,
            color: "var(--pnv-primary-text-on-tint)",
            background: "var(--pnv-primary-tint)",
            border: "1px solid var(--pnv-primary-tint-border)",
            borderRadius: 4,
            padding: "1px 5px",
            letterSpacing: "0.03em",
          }}
          data-tip="Opened from a .pnlproject bundle — Save updates the bundle"
        >
          BUNDLE
        </span>
      )}
      <span ref={titleRef} style={{ display: "flex", flex: "0 0 auto" }}>
        <ModelTitle
          filePath={filePath}
          bundleOrigin={bundleOrigin}
          available={available}
          onNeeds={setNeeds}
          cardOpen={cardOpen}
          setCardOpen={setCardOpen}
        />
      </span>
      {/* The attention marks, side by side; or, with the tags on (#599), two
          rows beside the title's two lines, one badge to a row, each
          centered on its line; a third badge starts a second column (#522).
          Cut off at the right when the window is too narrow for them and the
          title's least width; clipped across only, so a badge's pop-up
          below still shows. */}
      <span
        ref={badgesRef}
        data-testid="model-badges"
        data-compact={compact ? "true" : undefined}
        style={{
          display: "grid",
          gridTemplateRows: tags ? BADGE_ROWS : "100%",
          height: TITLE_BLOCK_HEIGHT,
          gridAutoFlow: "column",
          gridAutoColumns: "max-content",
          columnGap: 6,
          alignItems: "center",
          justifyItems: "start",
          minWidth: 0,
          flex: "0 1 auto",
          overflowX: "clip",
          overflowY: "visible",
        }}
      >
        <BadgeCompactContext.Provider value={compact}>
          {tags && <FormatBadge />}
          {tags && <EditModeBadge />}
          {tags ? <PnlSourceBadge /> : <EditingPsyNeuLinkMark cardOpen={cardOpen} onToggleCard={toggleCard} />}
          {/* Always here, shown or not: it runs autosave's timer. */}
          <AutosaveStatus cardOpen={cardOpen} onToggleCard={toggleCard} />
        </BadgeCompactContext.Provider>
      </span>
    </span>
  );
}

/**
 * The "view only" tag: shown only while the model is locked. (#1116, #1309)
 * Like the two below, only with Show tags beside the model name on (#599);
 * without it the title's second line says "read only" and the model card why.
 *
 * The lock lives in the model's layout file rather than in a user preference,
 * so a curated model can ship locked and stay locked for whoever opens it. The
 * API enforces it; this shows it, and clicking the tag unlocks. Locking lives
 * in the File menu ("Lock this model (view only)"), so an unlocked model —
 * the normal case — shows nothing: a status is shown only when it is the
 * exception (docs/settings-etiquette.md).
 *
 * Not shown while the file is a protected PsyNeuLink file (#1305): the
 * PnlSourceBadge and the editor's banner already say why it can't be edited,
 * and the location rule answers the question the lock would. For a model
 * locked inside a checkout you then protect (#1346), the toolbar shows the
 * stricter rule only: the checkout tag says "protected", and its tooltip
 * says the model is locked too, so allowing edits isn't a surprise.
 */
function EditModeBadge() {
  const filePath = useModelStore((s) => s.filePath);
  const pnlProtected = usePnlSourceStore((s) => isProtected(s.status));
  const inCheckout = usePnlSourceStore((s) => isOwnCheckout(s.status));
  const mode = useEditLockStore((s) => s.mode);
  const rule = useEditLockStore((s) => s.rule);
  const setMode = useEditLockStore((s) => s.setMode);
  const addNotification = useNotificationStore((s) => s.addNotification);
  const compact = useBadgesCompact();

  if (!filePath || mode !== "viewOnly" || pnlProtected) return null;

  const style: React.CSSProperties = {
    marginLeft: 6,
    fontSize: "var(--pnv-fs-10)",
    padding: "1px 6px",
    borderRadius: 3,
    border: "1px solid var(--pnv-warning-tag-border)",
    background: "var(--pnv-warning-tint)",
    color: "var(--pnv-warning-tag-text)",
  };

  // #1346: the file says "# PsyNeuView: protected permanently". PsyNeuView
  // offers no unlock, so the tag is a label, not a button; its tooltip says
  // what does work.
  if (rule === "protectedPermanently") {
    return (
      <span
        data-testid="edit-mode-badge"
        data-rule={rule}
        {...chip(
          compact,
          "protected permanently",
          "protected",
          style,
          "This model's file says \"# PsyNeuView: protected permanently\" near the top, so PsyNeuView " +
            "won't change it: the graph, the inspector and the code editor are read only, and there is no " +
            "unlock here. Moving nodes is still fine. To work on it, use Save a copy as… (the copy starts " +
            "unprotected). To make this file editable, remove that line in another editor or with git.",
        )}
      />
    );
  }

  const unlock = async () => {
    if (!(await setMode("editable"))) addNotification("error", "Couldn't unlock this model.");
  };

  return (
    <button
      data-testid="edit-mode-badge"
      data-rule={rule ?? "lock"}
      onClick={unlock}
      {...chip(
        compact,
        rule === "protected" ? "view only · protected" : "view only",
        rule === "protected" ? "view only" : undefined,
        { ...style, cursor: "pointer" },
        rule === "protected"
          ? "This model's file says \"# PsyNeuView: protected\" near the top, so it opens read only: the " +
            "graph, the inspector and the code editor can't change it. Moving nodes is still fine. Click to " +
            "unlock it (also File ▸ Unlock this model); PsyNeuView remembers the unlock for this file on " +
            "this computer, and the line stays in the file."
          : (inCheckout
              ? "This model is locked (view only) inside your PsyNeuLink checkout: the graph, the inspector " +
                "and the code editor can't change it, while the checkout's other files stay editable. "
              : "This model is locked: the graph, the inspector and the code editor can't change it. ") +
            "Moving nodes is still fine. Click to unlock it (also File ▸ Unlock this model).",
      )}
    />
  );
}

/** Why there is nothing for Tidy inputs and outputs to do now, or null. */
function tidyRefusal(autoLayout: boolean): string | null {
  const canvas = canvasTidyHandle();
  if (!canvas) return "Show the graph to tidy its inputs and outputs";
  if (autoLayout)
    return "The layout is automatic: Settings ▸ Appearance ▸ Keep inputs on the bottom and outputs on top looks after it";
  if (ioRowViolations(canvas.nodes()).length === 0)
    return "Every composition already has its inputs on the bottom row and its outputs on the top";
  return null;
}

/** How long after a change the canvas has settled enough to look at its rows. */
const TIDY_LOOK_MS = 400;

/**
 * Whether Tidy has anything to do, kept current for the Mac app's native View
 * menu, which can't ask as it opens the way the page's row does. Looked at
 * once the canvas has settled after any change to what it shows. (Not after
 * each step of History, as it was: one drag after another is often no step of
 * its own there, and the item stayed grey, #767.)
 */
function useMacTidyState(): boolean {
  const filePath = useModelStore((s) => s.filePath);
  const autoLayout = useModelStore((s) => s.autoLayout);
  const [canTidy, setCanTidy] = useState(false);
  useEffect(() => {
    // Nothing is followed in a browser, which has no native menu to keep.
    if (!hasSettingsBridge()) return;
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setCanTidy(!!filePath && tidyRefusal(autoLayout) === null), TIDY_LOOK_MS);
    };
    look();
    const stop = onCanvasNodesChanged(look);
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [filePath, autoLayout]);
  return canTidy;
}

/**
 * Tidy inputs and outputs, as a row of the View menu (#219; the Layout menu until #712).
 *
 * A layout you saved never moves by itself, whatever Settings ▸ Appearance ▸
 * Keep inputs on the bottom and outputs on top says. Where one breaks the
 * rule (utils/ioRows.ts), this puts each composition's inputs on its bottom
 * row and its outputs on its top row, as a History step that Undo takes back.
 * Shown while a model is open; greyed out, saying why, when the layout is
 * automatic (the setting looks after that) or there is nothing to tidy.
 */
function TidyIoRowsMenuItem({ onDone }: { onDone: () => void }) {
  const filePath = useModelStore((s) => s.filePath);
  const autoLayout = useModelStore((s) => s.autoLayout);
  if (!filePath) return null;
  const why = tidyRefusal(autoLayout);
  return (
    <MenuItem
      label="Tidy inputs and outputs"
      testId="layout-menu-tidy-io-rows"
      disabledReason={why}
      tip="Move each composition's inputs onto its bottom row and its outputs onto its top row. Undo puts them back."
      onSelect={() => {
        onDone();
        canvasTidyHandle()?.tidy();
      }}
    />
  );
}

/**
 * Whether the open model can be locked or unlocked, and doing it: for the File
 * menu's row and the Mac app's native one. Null when neither offers it.
 */
function useLockModel() {
  const filePath = useModelStore((s) => s.filePath);
  const managed = usePnlSourceStore((s) => isManaged(s.status));
  const inCheckout = usePnlSourceStore((s) => isOwnCheckout(s.status));
  const mode = useEditLockStore((s) => s.mode);
  const rule = useEditLockStore((s) => s.rule);
  const unlockedHere = useEditLockStore((s) => s.unlockedHere);
  const setMode = useEditLockStore((s) => s.setMode);
  const addNotification = useNotificationStore((s) => s.addNotification);

  if (!filePath || !mode || managed) return null;
  const locked = mode === "viewOnly";
  return {
    rule,
    unlockedHere,
    inCheckout,
    locked,
    permanent: rule === "protectedPermanently",
    choose: async () => {
      const ok = await setMode(locked ? "editable" : "viewOnly");
      if (!ok) addNotification("error", locked ? "Couldn't unlock this model." : "Couldn't lock this model.");
    },
  };
}

/**
 * Lock / Unlock, as a row of the File menu (#1309; the Layout menu's until #712).
 *
 * Hidden when no model is open, and for a PsyNeuLink that PsyNeuView manages
 * (GitHub, PyPI, a kept release, #1305): that file is read only whatever the
 * lock says, so there is nothing for a lock to add.
 *
 * Shown for your own checkout, editable or protected (#1346): there the lock
 * protects one model while the rest of the checkout stays editable, and a
 * lock set while the checkout is protected is still in force after edits are
 * allowed again. It is kept in the model's layout file, which for a checkout
 * sits beside the model in the repo, so it travels with it if committed.
 */
function LockModelMenuItem({ onDone }: { onDone: () => void }) {
  const lock = useLockModel();
  if (!lock) return null;
  const { rule, unlockedHere, inCheckout, locked } = lock;

  // #1346: "# PsyNeuView: protected permanently" in the file. No unlock is
  // offered anywhere, so the row says why instead of offering one.
  if (lock.permanent) {
    return (
      <div
        data-testid="layout-menu-protected-permanently"
        style={{ ...menuRowStyle(false), cursor: "default", color: "var(--pnv-text-hint)", whiteSpace: "normal", maxWidth: 260 }}
      >
        Protected permanently by a line in its file. Use Save a copy as… to work on a copy.
      </div>
    );
  }

  return (
    <MenuItem
        label={locked ? "Unlock this model" : "Lock this model (view only)"}
        testId="layout-menu-lock-model"
        onSelect={() => {
          onDone();
          void lock.choose();
        }}
        tip={
          (locked
            ? rule === "protected"
              ? "Let the graph, the inspector and the code editor change this model again. Its file says \"# PsyNeuView: protected\"; the unlock is remembered for this file on this computer and the line stays."
              : "Let the graph, the inspector and the code editor change this model again"
            : unlockedHere
              ? "Its file says \"# PsyNeuView: protected\" and you unlocked it on this computer. Lock it again so it opens read only, as the file asks."
              : "Keep the graph, the inspector and the code editor from changing this model. Moving nodes is still fine. The lock is saved with the model's layout file.") +
          (inCheckout && !locked ? " The rest of your PsyNeuLink checkout stays as it is." : "")
        }
      />
  );
}

/**
 * Says when the open file belongs to the active PsyNeuLink (#1225).
 *
 * From GitHub or PyPI it's read only, full stop: no click, just the reason.
 * The user's own local checkout is editable by default (#1305); clicking the
 * badge protects that checkout from edits, or allows them again. The backend
 * enforces both; this shows the state and, for a checkout, flips it.
 */
/**
 * The model's own rule, for the checkout tag's tooltip (#1346): what stays
 * read only after the checkout's own rule is undone, and how to undo that.
 */
function modelRuleNote(rule: string | null, checkoutProtected: boolean): string {
  const also = checkoutProtected ? "also " : "";
  if (rule === "protectedPermanently") {
    return `This model's file ${also}says "# PsyNeuView: protected permanently", so it stays read only whatever this tag says; only removing that line outside PsyNeuView changes it.`;
  }
  if (rule === "protected") {
    return `This model's file ${also}says "# PsyNeuView: protected", so it stays read only until you unlock it${checkoutProtected ? " too" : ""} (File ▸ Unlock this model).`;
  }
  return checkoutProtected
    ? "This model is also locked (view only), so it stays read only until you unlock it too (File ▸ Unlock this model)."
    : 'This model is locked (view only), so it stays read only: click the "view only" tag to unlock it.';
}

function PnlSourceBadge() {
  const status = usePnlSourceStore((s) => s.status);
  // The per-model lock, for the tooltip only (#1346): which of the two rules
  // applies to this model, and what allowing edits will and won't undo.
  const locked = useEditLockStore((s) => s.mode === "viewOnly");
  // ...and, since #1346 part 2, whether that is the lock or a protection line.
  const rule = useEditLockStore((s) => s.rule);
  const setProtected = usePnlSourceStore((s) => s.setProtected);
  const addNotification = useNotificationStore((s) => s.addNotification);
  const compact = useBadgesCompact();

  if (!status?.owned) return null;

  const style = (editable: boolean): React.CSSProperties => ({
    marginLeft: 6,
    fontSize: "var(--pnv-fs-10)",
    padding: "1px 6px",
    borderRadius: 3,
    border: `1px solid ${editable ? "var(--pnv-primary-tint-border)" : "var(--pnv-warning-tag-border)"}`,
    background: editable ? "var(--pnv-primary-tint)" : "var(--pnv-warning-tint)",
    color: editable ? "var(--pnv-primary-deep)" : "var(--pnv-warning-tag-text)",
  });

  if (status.kind !== "local") {
    const from = status.kind === "github" ? "GitHub" : "PyPI";
    return <ManagedSourceBadge from={from} title={status.message} style={style(false)} />;
  }

  const editable = !!status.editable;
  const toggle = async () => {
    if (!(await setProtected(editable))) {
      addNotification("error", "Couldn't change whether your PsyNeuLink checkout can be edited.");
    }
  };
  return (
    <button
      data-testid="pnl-source-badge"
      onClick={toggle}
      {...chip(
        compact,
        editable ? "your PsyNeuLink checkout · editing" : "your PsyNeuLink checkout · protected",
        editable ? "checkout · editing" : "checkout · protected",
        { ...style(editable), cursor: "pointer" },
        editable
          ? locked
            ? `${status.message} ${modelRuleNote(rule, false)} Click here to protect the whole checkout from edits.`
            : `${status.message} Click to protect this checkout from edits.`
          : locked
            ? `${status.message} Click to allow edits. ${modelRuleNote(rule, true)}`
            : `${status.message} Click to allow edits.`,
      )}
    />
  );
}

/**
 * The "PsyNeuLink from … · read only" tag, for a PsyNeuLink that PsyNeuView
 * manages (#50). The editor's banner explains it too, but only while the code
 * editor is open; clicking the tag says the same thing from the toolbar and
 * offers the way out, Save a copy as… (the same `requestSaveCopy` the banner
 * of a permanently protected model uses). Escape, the ×, a click outside or
 * the tag again close it.
 */
function ManagedSourceBadge({ from, title, style }: { from: string; title?: string; style: React.CSSProperties }) {
  const [open, setOpen] = useState(false);
  const compact = useBadgesCompact();
  const ref = useRef<HTMLSpanElement | null>(null);
  // Where the note goes: under the tag, kept inside the window. Fixed rather
  // than absolute, because the badges beside the model title are cut off at
  // the right when space is short (#422), and that would cut the note off and
  // leave its button under the canvas.
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const toggle = () => {
    if (!open && ref.current) {
      const r = ref.current.getBoundingClientRect();
      setAt({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - 328)) });
    }
    setOpen((o) => !o);
  };

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      // The walkthrough bar's buttons (Next, Replay) aren't "elsewhere": a
      // step can open this menu and the next one point inside it (#569).
      if ((e.target as HTMLElement).closest?.('[data-testid="tour-bar"]')) return;
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);
  useDismiss(open, () => setOpen(false));

  const saveCopy = () => {
    setOpen(false);
    requestSaveCopy();
  };

  return (
    <span ref={ref} style={{ position: "relative", display: "inline-flex" }}>
      <button
        type="button"
        data-testid="pnl-source-badge"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={toggle}
        {...chip(
          compact,
          `PsyNeuLink from ${from} · read only`,
          `${from} · read only`,
          { ...style, cursor: "pointer" },
          `${title ? `${title} ` : ""}Click to see why, and how to work on a copy.`,
        )}
      />
      {open && (
        <div
          role="dialog"
          aria-labelledby="pnl-read-only-note-title"
          data-testid="pnl-read-only-note"
          style={{
            position: "fixed",
            top: at?.top ?? 0,
            left: at?.left ?? 0,
            // Above the panel dividers (panel-edge handles, z-index 35), like the Open menu (#1391).
            zIndex: Z_MENU,
            width: 320,
            display: "flex",
            flexDirection: "column",
            background: "var(--pnv-surface)",
            border: "1px solid var(--pnv-border)",
            borderRadius: 6,
            boxShadow: "var(--pnv-shadow-popover)",
            whiteSpace: "normal",
            fontFamily: "inherit",
            textAlign: "left",
          }}
        >
          <DialogHeader title="Why this file is read only" titleId="pnl-read-only-note-title" onClose={() => setOpen(false)} compact />
          <div style={{ padding: "10px 12px", fontSize: "var(--pnv-fs-12)", lineHeight: 1.5, color: "var(--pnv-text)" }}>
            <p style={{ margin: "0 0 8px" }}>
              This file is part of the PsyNeuLink that PsyNeuView installed from {from}. PsyNeuView keeps it read
              only, so it stays the same as where it came from and an update can replace it.
            </p>
            <p style={{ margin: 0 }}>
              To change it, save your own copy and work on that. Moving nodes is fine here: the layout is kept
              separately.
            </p>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", padding: "0 12px 12px" }}>
            <Button kind="primary" size="compact" data-testid="pnl-read-only-note-save-copy" onClick={saveCopy}>
              Save a copy as…
            </Button>
          </div>
        </div>
      )}
    </span>
  );
}

/**
 * The file's format, in words (#523): "Python script · not standard format"
 * or "Standard format". It used to be an orange FREE-FORM tag that read like
 * a warning. A click explains what it means and what is limited, and for a
 * Python script offers Convert to Standard Format (which asks first). The
 * model card says the same.
 */
function FormatBadge() {
  const source = useModelStore((s) => s.source);
  const filePath = useModelStore((s) => s.filePath);
  const starConverted = useModelStore((s) => s.starImportConverted);
  const { readOnly } = useModelAccess();
  const compact = useBadgesCompact();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement | null>(null);
  // Fixed, not absolute: the badges are clipped across when space is short.
  const [at, setAt] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      // The walkthrough bar's buttons (Next, Replay) aren't "elsewhere": a
      // step can open this menu and the next one point inside it (#569).
      if ((e.target as HTMLElement).closest?.('[data-testid="tour-bar"]')) return;
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);
  useDismiss(open, () => setOpen(false));

  const format = modelFormat(source, starConverted);
  if (!format) return null;
  const words = FORMAT_BADGE[format];
  const standard = format === "standard";
  const style: React.CSSProperties = standard
    ? {
        color: "var(--pnv-success)",
        background: "color-mix(in srgb, var(--pnv-success) 7%, transparent)",
        border: "1px solid color-mix(in srgb, var(--pnv-success) 27%, transparent)",
        cursor: "pointer",
      }
    : {
        color: "var(--pnv-text-secondary)",
        background: "var(--pnv-surface-muted)",
        border: "1px solid var(--pnv-border)",
        cursor: "pointer",
      };
  const toggle = () => {
    if (!open && ref.current) {
      const r = ref.current.getBoundingClientRect();
      setAt({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - 348)) });
    }
    setOpen((o) => !o);
  };

  return (
    <span ref={ref} style={{ position: "relative", display: "inline-flex" }}>
      <button
        type="button"
        data-testid="format-badge"
        data-format={format}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={toggle}
        {...chip(compact, words.text, words.short, style, "Click for what this means")}
      />
      {open && (
        <div
          role="dialog"
          aria-labelledby="format-note-title"
          data-testid="format-note"
          style={{
            position: "fixed",
            top: at.top,
            left: at.left,
            zIndex: Z_MENU,
            width: 340,
            display: "flex",
            flexDirection: "column",
            background: "var(--pnv-surface)",
            border: "1px solid var(--pnv-border)",
            borderRadius: 6,
            boxShadow: "var(--pnv-shadow-popover)",
            whiteSpace: "normal",
            textAlign: "left",
          }}
        >
          <DialogHeader title={FORMAT_NAME[format]} titleId="format-note-title" onClose={() => setOpen(false)} compact />
          <div style={{ padding: "10px 12px", fontSize: "var(--pnv-fs-12)", lineHeight: 1.5, color: "var(--pnv-text)" }}>
            {FORMAT_EXPLANATION[format]}
            {!standard && ` ${convertNote(readOnly)}`}
          </div>
          {!standard && filePath && !readOnly && (
            <div style={{ display: "flex", justifyContent: "flex-end", padding: "0 12px 12px" }}>
              <ConvertButton filePath={filePath} compact testId="format-note-convert" />
            </div>
          )}
        </div>
      )}
    </span>
  );
}

const LAYOUT_PRESETS: { id: LayoutPreset; label: string; title: string }[] = [
  { id: "graph", label: "Graph only", title: "Show only the graph canvas" },
  { id: "code-graph", label: "Code + Graph", title: "Python editor beside the graph" },
  { id: "graph-inspector", label: "Graph + Inspector", title: "Graph above the inspector/run tabs" },
  { id: "everything", label: "Everything", title: "Show all panels (code, graph, tabs, palette)" },
];

/** A walkthrough's name in the Tutorials menu, with its place in its series. */
function walkthroughRowTitle(w: Walkthrough): string {
  const place = w.orientation ?? w.psyneulink;
  return place !== undefined ? `${place}. ${w.title}` : w.title;
}

/**
 * Entry point to the guided walkthroughs (#1181).
 *
 * Until this existed the only way to start one was `?tour=<id>` on the URL,
 * which meant nobody found them without being told. The list comes straight
 * from the walkthrough registry, so adding a YAML file under
 * `src/walkthroughs/` puts it in this menu — no second place to keep in sync.
 */
function WalkthroughMenu() {
  const activeTourId = useTourStore((s) => s.activeTourId);
  const stopTour = useTourStore((s) => s.stopTour);

  // One of the menu bar's menus (#712): hovering from View opens it.
  const menu = useMenuBarMenu("tutorials", () => recordActivity("menu", "Tutorials menu opened"));
  const open = menu.open;
  const setOpen = menu.setOpen;
  const ref = menu.ref;
  // Help ▸ Tutorials and walkthroughs opens this menu (#292).
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_TUTORIALS_MENU, show);
    return () => window.removeEventListener(OPEN_TUTORIALS_MENU, show);
  }, [setOpen]);

  // #136: the course's section can be hidden from Settings; hidden means
  // left out of the menu, nothing more (a course walkthrough still opens
  // by link).
  const hideCourse = useTutorialsMenuStore((s) => s.hideCourse);
  const groups = visibleMenuGroups(menuGroups(), hideCourse);
  // #8: section headings fold, like the Open menu's. Remembered; the running
  // walkthrough's section opens whenever the menu does.
  const [folded, setFolded] = useState<Set<string>>(() => loadFoldedSections());
  useEffect(() => {
    if (!open) return;
    setFolded((prev) => {
      const next = unfoldActive(prev, groups, activeTourId);
      if (next !== prev) saveFoldedSections(next);
      return next;
    });
    // Re-checked each time the menu opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeTourId]);
  const toggleGroup = (id: string) =>
    setFolded((prev) => {
      const next = toggleFolded(prev, id);
      saveFoldedSections(next);
      return next;
    });
  // #1310: "Maybe later" on the first-launch offer puts a reminder here, until
  // a part of the orientation is started or the reminder is dismissed.
  const [offerChoice, setOfferChoice] = useState(readOfferChoice());
  useEffect(() => {
    if (open) setOfferChoice(readOfferChoice());
  }, [open]);
  const remind = shouldRemindFromMenu(offerChoice);
  const orientationParts = orientationWalkthroughs();
  const firstPart = orientationParts[0];
  const orientationMinutes = orientationParts.reduce((sum, w) => sum + (w.minutes ?? 3), 0);
  const start = (id: string) => {
    // Starting any part of the orientation answers the offer.
    if (orientationWalkthroughs().some((w) => w.id === id) && readOfferChoice() !== "never") {
      writeOfferChoice("started");
      setOfferChoice("started");
    }
    void chooseTutorialStart(id);
    setOpen(false);
  };

  // The Mac app's native Tutorials menu lists the same walkthroughs, under the
  // same headings (PsyNeuView-MacApp#110).
  useMacMenuCommand(MAC_MENU_COMMANDS.startWalkthrough, { enabled: true }, (id) => {
    if (id && getWalkthrough(id)) start(id);
  });
  useMacMenuCommand(MAC_MENU_COMMANDS.stopWalkthrough, { enabled: !!activeTourId }, () => stopTour());
  useEffect(() => {
    setMacMenuPart({
      tutorials: visibleMenuGroups(menuGroups(), hideCourse).map((group) => ({
        title: group.title,
        entries: group.walkthroughs.map((w) => ({
          which: w.id,
          title: walkthroughRowTitle(w),
          checked: w.id === activeTourId,
        })),
      })),
    });
  }, [hideCourse, activeTourId]);

  return (
    <div ref={ref} style={{ position: "relative", display: "inline-block" }}>
      <button
        {...menu.triggerProps}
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
        Tutorials {"\u25be"}
        {remind && (
          <span
            aria-hidden="true"
            style={{ display: "inline-block", width: 7, height: 7, borderRadius: "50%", background: "var(--pnv-warning)", marginLeft: 6, verticalAlign: "middle" }}
          />
        )}
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Tutorials"
          data-testid="walkthrough-menu-list"
          data-pnv-menu="Tutorials"
          onKeyDown={menu.onMenuKeyDown}
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            // Above the panel dividers (panel-edge handles, z-index 35), like the Open menu (#1391).
            zIndex: Z_MENU,
            minWidth: 340,
            // The list outgrows a short window; scroll inside the window instead of off its bottom.
            maxHeight: "calc(100vh - 56px)",
            overflowY: "auto",
            background: "var(--pnv-surface)",
            border: "1px solid var(--pnv-border)",
            borderRadius: 6,
            boxShadow: "var(--pnv-shadow-popover)",
            padding: 4,
          }}
        >
          {remind && firstPart && (
            <div
              data-testid="walkthrough-offer-reminder"
              style={{ margin: 4, padding: "6px 8px", fontSize: "var(--pnv-fs-12)", color: "var(--pnv-warning-text-on-tint)", background: "var(--pnv-warning-tint)", border: "1px solid var(--pnv-warning-border)", borderRadius: 5 }}
            >
              You put off the orientation. It's {orientationParts.length} short parts, about {orientationMinutes} minutes in all.{" "}
              <Button
                kind="link"
                data-testid="walkthrough-offer-reminder-start"
                onClick={() => start(firstPart.id)}
              >
                Start part 1
              </Button>
              {" · "}
              <button
                type="button"
                data-testid="walkthrough-offer-reminder-dismiss"
                onClick={() => {
                  writeOfferChoice("never");
                  setOfferChoice("never");
                }}
                style={{ border: "none", background: "none", color: "var(--pnv-warning-tag-text)", cursor: "pointer", padding: 0, font: "inherit" }}
              >
                Don't remind me
              </button>
            </div>
          )}
          {groups.map((group) => (
            <div
              key={group.title}
              data-testid={`walkthrough-group-${group.id}`}
            >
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
              {!folded.has(group.id) && group.walkthroughs.map((w) => (
                <button
                  key={w.id}
                  data-testid={`walkthrough-${w.id}`}
                  onClick={() => start(w.id)}
                  data-tip={
                    w.model
                      ? `Runs against ${w.model}`
                      : "Builds its own model — start from anywhere"
                  }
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
                  <span>
                    {walkthroughRowTitle(w)}
                  </span>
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
              <span style={{ display: "block", height: 1, background: "var(--pnv-border-faint)", margin: "4px 4px" }} />
              <button
                data-testid="walkthrough-stop"
                onClick={() => {
                  stopTour();
                  setOpen(false);
                }}
                style={menuRowStyle(false)}
                onMouseEnter={(e) => (e.currentTarget.style.background = MENU_ROW_HOVER)}
                onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
              >
                Stop the current walkthrough
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** A menu bar button (File ▾, Edit ▾, View ▾, Tutorials ▾): the size Layout ▾ always had. */
function menuTriggerStyle(open: boolean): React.CSSProperties {
  return {
    fontSize: "var(--pnv-fs-13)",
    padding: "4px 10px",
    cursor: "pointer",
    ...toggleColours(open),
    borderRadius: 4,
  };
}

/**
 * Pause watching for changes, as a row of the File menu (#712). The same
 * switch as in the file-watch popover at the right end of the diagnostics bar
 * (SyncIndicator), which stays: pausing stops PsyNeuView picking up edits
 * made outside it, and resuming picks them up again.
 */
function PauseWatchingMenuItem({ onDone }: { onDone: () => void }) {
  const filePath = useModelStore((s) => s.filePath);
  const paused = useSyncStore((s) => s.paused);
  const setPaused = useSyncStore((s) => s.setPaused);
  if (!filePath) return null;
  return (
    <MenuItem
      label="Pause watching for changes"
      testId="file-menu-pause-watching"
      checked={paused}
      tip={
        paused
          ? "Watching is paused: edits made outside PsyNeuView are not picked up. Choose again to resume."
          : "Stop picking up edits made to the file outside PsyNeuView, until you resume"
      }
      onSelect={() => {
        onDone();
        setPaused(!paused);
      }}
    />
  );
}

/**
 * Edit ▾ (#712): Undo and Redo (also one click on ↩ ↪ beside the menus),
 * History… (the History panel, which had a button of its own), and Add
 * component…, which opens the Components panel with its search ready.
 */
function EditMenu() {
  const menu = useMenuBarMenu("edit", () => recordActivity("menu", "Edit menu opened"));
  const undo = useUndoRedoState();
  const setHistoryOpen = useMenuBarStore((s) => s.setHistoryOpen);
  const graphVisible = useLayoutStore((s) => s.graphVisible);
  const pick = (action: () => void) => () => {
    menu.setOpen(false);
    action();
  };
  const addComponent = () => {
    // The Components panel sits beside the graph.
    if (!graphVisible) setPanelVisibleOrExplain("graph", true);
    usePaletteStore.getState().setOpen(true);
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        document.querySelector<HTMLInputElement>('input[aria-label="Search components"]')?.focus(),
      ),
    );
  };
  // The Mac app's native Edit menu (PsyNeuView-MacApp#110). Cut, Copy, Paste
  // and Select All are its own.
  useMacUndoCommands(undo);
  useMacMenuCommand(MAC_MENU_COMMANDS.history, { enabled: true }, () => setHistoryOpen(true));
  useMacMenuCommand(MAC_MENU_COMMANDS.addComponent, { enabled: true }, addComponent);
  return (
    <div ref={menu.ref} style={{ position: "relative", display: "inline-block" }}>
      <button
        {...menu.triggerProps}
        data-testid="edit-menu-button"
        data-tip="Undo, redo, the History of your changes, and adding a component"
        style={menuTriggerStyle(menu.open)}
      >
        Edit {"▾"}
      </button>
      {menu.open && (
        <div
          role="menu"
          aria-label="Edit"
          data-testid="edit-menu-list"
          data-pnv-menu="Edit"
          onKeyDown={menu.onMenuKeyDown}
          style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, minWidth: 220, ...MENU_PANEL_STYLE }}
        >
          <SubmenuScope>
            <MenuItem
              label="Undo"
              keys={undo.undoKeys}
              testId="edit-menu-undo"
              disabledReason={undo.canUndo ? null : "Nothing to undo"}
              tip={undo.undoTip}
              onSelect={pick(undo.undo)}
            />
            <MenuItem
              label="Redo"
              keys={undo.redoKeys}
              testId="edit-menu-redo"
              disabledReason={undo.canRedo ? null : "Nothing to redo"}
              tip={undo.redoTip}
              onSelect={pick(undo.redo)}
            />
            <MenuItem
              label="History…"
              testId="history-button"
              tip="Show action history, and how each action changed the code"
              onSelect={pick(() => setHistoryOpen(true))}
            />
            <MenuSeparator />
            <MenuItem
              label="Add component…"
              testId="edit-menu-add-component"
              tip="Open the Components panel, ready to search for a component to add"
              onSelect={pick(addComponent)}
            />
          </SubmenuScope>
        </div>
      )}
      <HistoryPanel />
    </div>
  );
}

/**
 * View ▾ (#712): the Layout menu as it was, under the name every app uses.
 * Which panels show (with their keys), the layouts, fitting the graph, tidying
 * inputs and outputs, and the model's diagnostics bar. Its test ids kept
 * their layout-menu- names, so the specs and walkthroughs reach it as before.
 */
function LayoutMenu() {
  const codeVisible = useLayoutStore((s) => s.codeVisible);
  const graphVisible = useLayoutStore((s) => s.graphVisible);
  const bottomVisible = useLayoutStore((s) => s.bottomVisible);
  const applyPreset = useLayoutStore((s) => s.applyPreset);
  const paletteOpen = usePaletteStore((s) => s.isOpen);
  const diagnosticsOpen = useMenuBarStore((s) => s.diagnosticsOpen);
  const setDiagnosticsOpen = useMenuBarStore((s) => s.setDiagnosticsOpen);
  const hasDiagnostics = useModelStore((s) => !!s.filePath && !!s.diagnostics);

  const menu = useMenuBarMenu("view", () => recordActivity("menu", "View menu opened"));
  const close = () => menu.setOpen(false);

  // #191: each row shows its shortcut, read from the same resolved set the
  // keys fire from, so a rebinding in Settings shows here at once.
  const shortcuts = useResolvedShortcuts();
  const keyFor = (id: string) => {
    const s = shortcuts.find((x) => x.id === id);
    return s ? displayBinding(s.binding) : "";
  };

  // Hiding the last visible of code/graph/bottom is blocked by the store, so
  // grey out that row's toggle to signal it can't be turned off right now. The
  // row stays clickable: a click on it brings up the notice that says why
  // nothing changed and what to do instead (#213).
  // Unless a blank screen is allowed (#215): then nothing is locked.
  const allowBlank = useLayoutStore((s) => s.allowBlank);
  const lastTopLevel = !allowBlank && [codeVisible, graphVisible, bottomVisible].filter(Boolean).length === 1;
  const panels: { id: AnyPanel; label: string; visible: boolean; locked: boolean; shortcut: string; onToggle: () => void }[] = [
    { id: "graph", label: "Graph canvas", visible: graphVisible, locked: lastTopLevel && graphVisible, shortcut: keyFor("layout.toggleGraph"), onToggle: () => setPanelVisibleOrExplain("graph", !graphVisible) },
    { id: "code", label: "Code editor", visible: codeVisible, locked: lastTopLevel && codeVisible, shortcut: keyFor("layout.toggleCode"), onToggle: () => setPanelVisibleOrExplain("code", !codeVisible) },
    { id: "bottom", label: "Inspector / tabs", visible: bottomVisible, locked: lastTopLevel && bottomVisible, shortcut: keyFor("layout.toggleBottom"), onToggle: () => setPanelVisibleOrExplain("bottom", !bottomVisible) },
    // #553: ticked while open; unticking folds it to the icon strip, as its edge tab does.
    // #608 decision 14: the tick means open; the strip, its folded state, is always there.
    { id: "palette", label: "Components panel (open)", visible: paletteOpen, locked: false, shortcut: keyFor("layout.togglePalette"), onToggle: () => usePaletteStore.getState().toggleOpen() },
  ];
  const toggleDiagnostics = () => setDiagnosticsOpen(!diagnosticsOpen);

  // The Mac app's native View menu (PsyNeuView-MacApp#110): the same rows. A
  // panel that can't be hidden stays choosable, and choosing it says why (#213).
  const macKeys = useMacMenuKeys();
  const macPanel = (i: number) => ({ enabled: true, checked: panels[i].visible });
  useMacMenuCommand(MAC_MENU_COMMANDS.toggleGraph, { ...macPanel(0), keys: macKeys("layout.toggleGraph") }, panels[0].onToggle);
  useMacMenuCommand(MAC_MENU_COMMANDS.toggleCode, { ...macPanel(1), keys: macKeys("layout.toggleCode") }, panels[1].onToggle);
  useMacMenuCommand(MAC_MENU_COMMANDS.toggleBottom, { ...macPanel(2), keys: macKeys("layout.toggleBottom") }, panels[2].onToggle);
  useMacMenuCommand(MAC_MENU_COMMANDS.togglePalette, { ...macPanel(3), keys: macKeys("layout.togglePalette") }, panels[3].onToggle);
  useMacMenuCommand(MAC_MENU_COMMANDS.applyLayout, { enabled: true }, (which) => {
    const preset = LAYOUT_PRESETS.find((p) => p.id === which);
    if (preset) applyPreset(preset.id);
  });
  useMacMenuCommand(MAC_MENU_COMMANDS.resetPanels, { enabled: true }, () => resetPanelLayout());
  useMacMenuCommand(MAC_MENU_COMMANDS.fitGraph, { enabled: graphVisible, keys: macKeys("view.fitGraph") }, () => runCommand("graph.fit"));
  useMacMenuCommand(MAC_MENU_COMMANDS.actualSize, { enabled: graphVisible, keys: macKeys("view.actualSize") }, () => runCommand("graph.actualSize"));
  const canTidy = useMacTidyState();
  useMacMenuCommand(MAC_MENU_COMMANDS.tidyIoRows, { enabled: canTidy }, () => canvasTidyHandle()?.tidy());
  useMacMenuCommand(
    MAC_MENU_COMMANDS.diagnostics,
    { enabled: hasDiagnostics, checked: hasDiagnostics && diagnosticsOpen },
    toggleDiagnostics,
  );

  return (
    <div ref={menu.ref} style={{ position: "relative", display: "inline-block" }}>
      <button
        {...menu.triggerProps}
        style={menuTriggerStyle(menu.open)}
        data-tip="Panels, layouts, fitting the graph, and the model's diagnostics"
        data-testid="layout-menu-button"
      >
        View {"▾"}
      </button>
      {menu.open && (
        <div
          role="menu"
          aria-label="View"
          data-testid="layout-menu-list"
          data-pnv-menu="View"
          onKeyDown={menu.onMenuKeyDown}
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            // Wide enough for each row and its key on one line (#191).
            minWidth: 240,
            ...MENU_PANEL_STYLE,
          }}
        >
          <SubmenuScope gutter>
          {panels.map((panel) => (
            <MenuItem
              key={panel.id}
              testId={`layout-menu-panel-${panel.id}`}
              label={panel.label}
              keys={panel.shortcut}
              checked={panel.visible}
              // Greyed, but a click still explains why it can't go (#213).
              explainOnClick={panel.locked}
              tip={
                panel.locked
                  ? "One panel has to stay open: show another panel before hiding this one"
                  : `Show/hide ${panel.label}`
              }
              onSelect={panel.onToggle}
            />
          ))}
          <MenuSeparator />
          <Submenu id="layouts" label="Layouts" testId="view-menu-layouts" listTestId="view-menu-layouts-list" tip="Arrange the panels in one of the standard layouts">
            {LAYOUT_PRESETS.map((p) => (
              <MenuItem
                key={p.id}
                label={p.label}
                testId={`layout-menu-preset-${p.id}`}
                tip={p.title}
                onSelect={() => {
                  applyPreset(p.id);
                  close();
                }}
              />
            ))}
          </Submenu>
          {/* Every panel back as on a new install; the notice says what and can undo it. */}
          <MenuItem
            label="Reset panel layout"
            testId="layout-menu-reset-panels"
            tip="Put every panel back as on a new install: the graph alone at the default sizes, the Legend in the corner it starts in, and the Components panel as its starting setting says"
            onSelect={() => {
              resetPanelLayout();
              close();
            }}
          />
          <MenuSeparator />
          {/* #289: recentring the graph, with the keys that do it. The same fit
              as the canvas's Fit button; nothing to fit while the graph is hidden. */}
          {[
            { testId: "layout-menu-fit", label: "Fit the graph", tip: "Fit the graph to the window", keys: [keyFor("view.fitGraph"), keyFor("view.fitGraphShift")], command: "graph.fit" as const },
            { testId: "layout-menu-actual-size", label: "Actual size", tip: "Show the graph at actual size (100%)", keys: [keyFor("view.actualSize")], command: "graph.actualSize" as const },
          ].map((row) => (
            <MenuItem
              key={row.testId}
              testId={row.testId}
              label={row.label}
              keys={row.keys.filter(Boolean).join("  ")}
              tip={row.tip}
              disabledReason={graphVisible ? null : "Show the graph canvas first"}
              onSelect={() => {
                runCommand(row.command);
                close();
              }}
            />
          ))}
          <TidyIoRowsMenuItem onDone={close} />
          <MenuSeparator />
          <MenuItem
            label="Model diagnostics"
            testId="view-menu-diagnostics"
            checked={hasDiagnostics && diagnosticsOpen}
            disabledReason={hasDiagnostics ? null : "Open a model to see its diagnostics"}
            tip="Open or close the model's diagnostics, in the bar under the toolbar"
            onSelect={() => {
              toggleDiagnostics();
              close();
            }}
          />
          {/* #109: no Settings… here. One obvious way in: the ⚙ beside the
              app name (and ⌘, in the Mac app). */}
          </SubmenuScope>
        </div>
      )}
    </div>
  );
}
