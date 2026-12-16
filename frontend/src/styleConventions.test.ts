/**
 * The palette and the button kinds, held across the whole frontend. (#1302)
 *
 * docs/ui-style-conventions.md: colours are palette tokens (styles/palette.css)
 * and buttons are the Button component's kinds. scripts/style-report.mjs
 * lists, per file, the colour literals and inline-styled <button>s that
 * remain. Every file is swept now, so this test takes the same scan and
 * fails for:
 *
 *  - any file that writes a colour by hand, except the exceptions the report
 *    allows (ALLOWED_COLOURS in scripts/style-report.mjs, each with why);
 *  - any file whose number of inline-styled <button>s changes — those that
 *    remain are controls that are not one of the kinds (a sidebar item, a
 *    fold heading, a listbox row, a chip, the ×, a toolbar toggle or menu
 *    row), listed below with what they are, so a new one has to be named
 *    here;
 *  - a token any file uses that palette.css does not define (a typo would
 *    otherwise fall back to no colour at all, silently).
 *
 * A source check, not a render: e2e/style-conventions.spec.ts checks the
 * computed styles in a browser against the tokens.
 */
import { readdirSync, readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { ALLOWED_COLOURS, paletteTokens, scan, unallowedColours } from "../scripts/style-report.mjs";
import { CHART_SERIES } from "./utils/paletteColor";
import { ALL_PNL_DEFS, ROLE_TOKENS } from "./constants/pnlTypes";

/**
 * The inline-styled <button>s a file still has, each a control that is not
 * one of the five kinds. The count must match exactly: one fewer means a row
 * here is stale, one more means a new raw button. A file not listed has none.
 */
const REMAINING_RAW_BUTTONS: Record<string, { count: number; what: string }> = {
  "components/common/SettingsPanel.tsx": { count: 1, what: "the sidebar's section items" },
  "components/common/settings/SettingsSearch.tsx": { count: 1, what: "Settings search results, in the sidebar like its section items (#271)" },
  "components/common/settings/shared.tsx": { count: 1, what: "a group's fold heading" },
  "components/common/settings/InstallControls.tsx": { count: 1, what: "the Switch to trigger, drawn like a select" },
  "components/common/settings/OpenMenuSection.tsx": { count: 1, what: "the ▲ ▼ reorder arrows" },
  "components/common/settings/ShortcutsSection.tsx": { count: 1, what: "a shortcut's key chip, which records when pressed" },
  "components/common/settings/SwitchListbox.tsx": { count: 3, what: "a group heading, an option row, Show older" },
  "components/common/FileBrowserModal.tsx": { count: 2, what: "a root folder chip, ↑ Up" },
  "components/common/VersionsPanel.tsx": { count: 1, what: "a version row in File ▸ Versions…, a list option with three lines (#722)" },
  "components/common/HistoryPanel.tsx": { count: 2, what: "a save marker row (#1349); a step row, which folds open (#418). Edit ▸ History… opens it (#712)" },
  "components/common/ValueGrid.tsx": { count: 1, what: "the list / grid segments beside a layer's values (#1387)" },
  "components/common/dialog/DialogHeader.tsx": { count: 2, what: "the × at its full/compact size, and inline" },
  "components/common/SyncIndicator.tsx": { count: 1, what: "the file-watch status in the diagnostics bar, which opens its popover (#103)" },
  // AutosaveStatus.tsx: the autosave status beside the model name is now a
  // chip styled by layout/badgeChip.ts, like the other badges there (#522).
  "components/inspector/InspectorPanel.tsx": { count: 1, what: "the node's name at the top, a field drawn as the title (#699)" },
  "components/inspector/scheduling/ScheduleWords.tsx": { count: 1, what: "a node's name within a schedule's sentence, which selects it (#770)" },
  "components/inspector/RunPanel.tsx": {
    count: 8,
    what:
      "the Node / Trial grouping segments; the Export JSON, YAML and CSV segments; the Show Δ toggle; " +
      "the Show N warnings fold on a failed run; a trial card's ×N steps fold; a debugger-snapshot category chip",
  },
  "components/graph/ScheduleMarks.tsx": { count: 1, what: "the clock on a node with a scheduling condition, part of the graph's picture (#770)" },
  "components/layout/Toolbar.tsx": {
    count: 20,
    what:
      "toolbar-sized buttons and the menu bar's triggers (⚙, File ▾, Edit ▾, View ▾, Tutorials ▾, Save: 6; #712); " +
      "File ▸ Open's catalog rows (catalog models, a folder heading: 7) and a section's fold heading and ⇅ reorder (2); " +
      "the Tutorials menu's rows (a walkthrough, Stop the current walkthrough: 2) and a Tutorials section's fold heading (1); " +
      "the unsaved dot beside the model name (1; the badges beside the name are chips styled by layout/badgeChip.ts, #522); " +
      "the reminder's quiet Don't remind me (1). The File, Edit and View menus' rows are menuBar.tsx's MenuItem",
  },
  "components/layout/menuBar.tsx": {
    count: 2,
    what: "a row of a toolbar menu (MenuItem) and a row that opens a submenu, File ▸ Open and the like (#712)",
  },
  "components/layout/ModelTitle.tsx": { count: 1, what: "the model title, which opens the model card (#422)" },
  "components/layout/HelpMenu.tsx": { count: 2, what: "the two toolbar menu triggers there, PsyNeuView ▾ (#729) and Help ▾ (#292); their rows are menuBar.tsx's MenuItem" },
  "components/inspector/TrialSetBar.tsx": { count: 2, what: "Set ▾, the trial-set menu's trigger, and that menu's rows (#673)" },
  "components/layout/DeveloperModeIndicator.tsx": { count: 3, what: "the Developer badge that opens its menu, and that menu's two rows" },
  "components/layout/DiaryRecordingPill.tsx": { count: 2, what: "the diary's Recording pill: its two halves, Recording (opens the diary) and Pause, a status in the toolbar's red, not a Button kind (#616)" },
  "components/graph/GraphToolbar.tsx": {
    count: 2,
    what: "Layout: Auto/Custom, Reset Custom Layout (the palette ◧ toggle went, #608 decision 2)",
  },
  "components/graph/GraphViewOptionsMenu.tsx": {
    count: 1,
    what: "Advanced Graph View Options ▾, a toolbar menu trigger (its rows are checkboxes, selects and Button kinds; #123)",
  },
  "components/editor/CodeEditor.tsx": {
    count: 6,
    what:
      "the header's font size A- and A+ (2), and the narrow header's − and + (2), smaller than a small button; " +
      "the + Snippet menu trigger and a snippet menu row (2)",
  },
  "components/editor/SidecarVariantPicker.tsx": {
    count: 4,
    what: "the Layout / Labels trigger, drawn like a select; a variant's name row, + Add variant, and a row's ↑ ↓ ↺ ✎ ⧉ ✕ icons",
  },
  "components/editor/SidecarPlacementPicker.tsx": { count: 2, what: "the Files: trigger, drawn like a select; a placement row" },
  "components/graph/MechanismNode.tsx": { count: 1, what: "a collapsed composition's + on the node" },
  "components/graph/CompositionNode.tsx": { count: 3, what: "a frame's ⤵ enter, ▣ inset toggle and − collapse" },
  "components/graph/GSCLegend.tsx": { count: 2, what: "the Legend button that shows a hidden legend, and the open legend's title, the handle it is dragged by (#593)" },
  "components/graph/GraphCanvas.tsx": { count: 1, what: "Compare with that version, in the stale-graph banner" },
  "components/graph/TraceControls.tsx": {
    count: 8,
    what: "the trace bar's ⏮ ◀ ▶ ⏭ (4), its run / trial segments (2), ▶ Auto-play / ⏸ Pause (1, #338) and ✕ clear (1), at the bar's size",
  },
  "App.tsx": { count: 2, what: "a bottom-panel tab (the panel's collapse is its edge handle now, #418), and the panel's dock button (#533)" },
  "components/graph/PaletteSidebar.tsx": {
    count: 2,
    what:
      "a tree's fold row, in the open panel and a strip menu alike (#706; the ◀ / › fold is the edge handle, #418; the header's ✕ is gone, #553); " +
      "the strip menu's ✕ (its breadcrumb went with #706)",
  },
  "components/common/DeveloperTestsModal.tsx": { count: 1, what: "a test file's fold heading, sticky above its tests (#418)" },
  "components/common/DiagnosticPanel.tsx": { count: 1, what: "the auto-conversion's Undo chip, 10px in a line of 11px text (#638 removed the quiet collapse)" },
  "components/common/TourBar.tsx": {
    count: 16,
    what:
      "the walkthrough bar's buttons at the bar's size and in its blue (Open the model, fit the graph, Next, Next on a finished step (#569), Back and the done steps' dots (#568), " +
      "Pause, Replay, Skip, Narration, End, and the caption's Narration heading that opens the voice setting; " +
      "#172's ways back, matching them: Go back to the tutorial's model, End tutorial, Undo my edits since this " +
      "step began, Start the tutorial over); kept as they were while the walkthroughs are being written",
  },
  "components/inspector/ShowGraphPanel.tsx": { count: 5, what: "Refresh among the option checkboxes; the zoom bar's −, +, Fit and 100% (22px)" },
  "components/graph/GraphStylePanel.tsx": { count: 2, what: "Apply and Reset, 12px text on 4×14, a size no kind has" },
  "components/common/UndoRedoButtons.tsx": { count: 2, what: "the toolbar's ↩ ↪ pair, joined, at the toolbar's size" },
  "components/graph/ValidationPanel.tsx": { count: 3, what: "the list's fold heading; a projection's name, which jumps to its line, for an unconnected and for a refused connection" },
  "components/graph/FocusBreadcrumb.tsx": { count: 2, what: "the breadcrumb's ⌂ Full model and a parent composition's crumb" },
  "components/graph/NodeContextMenu.tsx": { count: 1, what: "a menu row" },
  "components/graph/GraphMenus.tsx": { count: 1, what: "a menu row, as NodeContextMenu's (#261)" },
  "components/graph/PortChooser.tsx": { count: 1, what: "a menu row, as NodeContextMenu's (#253)" },
  "components/graph/ProjectionDirectionChooser.tsx": { count: 1, what: "a menu row, as PortChooser's (#618)" },
  "components/graph/OffscreenNodesIndicator.tsx": { count: 1, what: "the off-screen notice over the canvas, which fits the graph" },
  "components/common/Combobox.tsx": { count: 1, what: "the ▼ inside the field that opens its list" },
};

/**
 * Files that may still write the bare generic "monospace" (#109). Everywhere
 * else code type is `var(--pnv-font-mono)` (styles/palette.css): the generic
 * is Courier on macOS. These are the graph canvas's own labels, left as they
 * are while the canvas's edges and nodes are being reworked elsewhere; each
 * moves to the token, and off this list, in its own change.
 */
const BARE_MONOSPACE_PENDING = new Set([
  "components/graph/ProjectionEdge.tsx",
  "components/graph/GSCEdge.tsx",
  "components/graph/MechanismNode.tsx",
  "components/graph/CIMNode.tsx",
  "components/graph/DanglingNode.tsx",
  "components/graph/GraphCanvas.tsx",
]);

/**
 * Three dots where the app means an ellipsis (#109): a label or a status
 * ends in "…", the one character, as macOS writes it (Open from path…,
 * Saving…). The pattern is three dots after a word and before the end of a
 * string, a tag or a line — not the spread operator. GraphCanvas.tsx keeps
 * its three status lines until the canvas work in flight lands.
 */
const THREE_DOTS = /(?<=[A-Za-z0-9)\]}])\.\.\.(?=["'`<\s)}\]]|$)/m;
const THREE_DOTS_PENDING = new Set(["components/graph/GraphCanvas.tsx"]);

const rows = scan();
const byFile = new Map(rows.map((r) => [r.file, r]));

describe("style conventions (#1302)", () => {
  it("lists only files that exist", () => {
    for (const f of Object.keys(REMAINING_RAW_BUTTONS)) expect(byFile.has(f), `${f} is not under src/`).toBe(true);
    for (const f of Object.keys(ALLOWED_COLOURS)) expect(byFile.has(f), `${f} is not under src/`).toBe(true);
  });

  it("writes no colour by hand, anywhere, beyond the allowed exceptions", () => {
    for (const r of rows) {
      expect(unallowedColours(r), `${r.file} writes colours itself; use a palette token (styles/palette.css)`).toEqual([]);
    }
  });

  it("allows only exceptions that are still used", () => {
    for (const [f, { literals }] of Object.entries(ALLOWED_COLOURS)) {
      expect([...byFile.get(f)!.colours].sort(), `${f}: ALLOWED_COLOURS is stale`).toEqual([...literals].sort());
    }
  });

  it("keeps each file's inline-styled <button>s to the ones named here", () => {
    for (const r of rows) {
      const allowed = REMAINING_RAW_BUTTONS[r.file]?.count ?? 0;
      expect(
        r.buttons,
        `${r.file}: ${r.buttons} inline-styled <button>s, ${allowed} expected (${REMAINING_RAW_BUTTONS[r.file]?.what ?? "none"}); use Button, or name the new one in REMAINING_RAW_BUTTONS`,
      ).toBe(allowed);
    }
  });

  it("uses only tokens palette.css defines", () => {
    const defined = paletteTokens();
    expect(defined.size).toBeGreaterThan(20);
    for (const r of rows) {
      for (const t of r.tokens) expect(defined.has(t), `${r.file} uses ${t}, which styles/palette.css does not define`).toBe(true);
    }
  });

  it("defines the chart series colours that paletteColor() reads", () => {
    // Charts take their colours through paletteColor(), not var(), so the
    // check above cannot see them.
    const defined = paletteTokens();
    for (const t of CHART_SERIES) expect(defined.has(t), `styles/palette.css does not define ${t}`).toBe(true);
  });

  it("defines a token for every component type and node role", () => {
    const defined = paletteTokens();
    for (const d of ALL_PNL_DEFS) {
      const m = /^var\((--pnv-type-[a-z0-9-]+)\)$/.exec(d.color);
      expect(m, `${d.type}'s colour should be a --pnv-type-* token, not ${d.color}`).not.toBeNull();
      expect(defined.has(m![1]), `styles/palette.css does not define ${m![1]}`).toBe(true);
    }
    for (const t of Object.values(ROLE_TOKENS)) expect(defined.has(t), `styles/palette.css does not define ${t}`).toBe(true);
  });

  it("writes code type as the --pnv-font-mono token, never the bare generic monospace (#109)", () => {
    const src = path.dirname(new URL(import.meta.url).pathname);
    for (const r of rows) {
      if (BARE_MONOSPACE_PENDING.has(r.file)) continue;
      const text = readFileSync(path.join(src, r.file), "utf8");
      const bare = text.match(/["'`]monospace["'`]/g) ?? [];
      expect(bare, `${r.file} writes "monospace" (Courier on a Mac); use "var(--pnv-font-mono)"`).toEqual([]);
    }
    for (const f of BARE_MONOSPACE_PENDING) {
      const text = readFileSync(path.join(src, f), "utf8");
      expect(/["'`]monospace["'`]/.test(text), `${f} no longer writes "monospace"; take it off BARE_MONOSPACE_PENDING`).toBe(true);
    }
    expect(paletteTokens().has("--pnv-font-mono")).toBe(true);
  });

  it('writes an ellipsis as "…", never three dots (#109)', () => {
    const src = path.dirname(new URL(import.meta.url).pathname);
    for (const r of rows) {
      if (THREE_DOTS_PENDING.has(r.file)) continue;
      const text = readFileSync(path.join(src, r.file), "utf8");
      const m = THREE_DOTS.exec(text);
      expect(m && text.slice(Math.max(0, m.index - 30), m.index + 4), `${r.file} writes "..."; use "…"`).toBeNull();
    }
    for (const f of THREE_DOTS_PENDING) {
      expect(THREE_DOTS.test(readFileSync(path.join(src, f), "utf8")), `${f} no longer writes "..."; take it off THREE_DOTS_PENDING`).toBe(true);
    }
  });

  it('e2e specs select the "…" labels, never three dots (#109)', () => {
    // A spec that looks for "Open from path..." waits out its timeout for a
    // button that no longer exists; catch it here, in seconds, instead.
    const e2e = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "e2e");
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
        d.isDirectory() ? walk(path.join(dir, d.name)) : d.name.endsWith(".ts") ? [path.join(dir, d.name)] : [],
      );
    for (const f of walk(e2e)) {
      const code = readFileSync(f, "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
      const m = THREE_DOTS.exec(code);
      expect(m && code.slice(Math.max(0, m.index - 40), m.index + 4), `${path.relative(e2e, f)} selects "..."; the app writes "…"`).toBeNull();
    }
  });

  it("defines nothing twice in palette.css", () => {
    const names = [...paletteTokens()];
    expect(new Set(names).size).toBe(names.length);
  });
});
