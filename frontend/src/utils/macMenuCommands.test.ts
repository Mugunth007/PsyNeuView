import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAC_MENU_COMMANDS, onMacMenuCommand } from "./macMenuCommands";

// The suite runs on node: `window` is a bare EventTarget here.
let w: any;

describe("the Mac app's menu commands (#729)", () => {
  beforeEach(() => {
    w = new EventTarget();
    vi.stubGlobal("window", w);
    vi.stubGlobal("CustomEvent", class extends Event {});
  });

  it("runs on the app's event, and says the page handles it", () => {
    const run = vi.fn();
    const off = onMacMenuCommand(MAC_MENU_COMMANDS.restartEngine, run);
    expect(w.__pnvMenuHandles["pnv:restart-engine"]).toBe(true);
    w.__pnvMenuRequests = { "pnv:restart-engine": true };
    window.dispatchEvent(new CustomEvent("pnv:restart-engine"));
    expect(run).toHaveBeenCalledTimes(1);
    expect(w.__pnvMenuRequests["pnv:restart-engine"]).toBe(false);
    // An event with no request flag (not from the app) does nothing.
    window.dispatchEvent(new CustomEvent("pnv:restart-engine"));
    expect(run).toHaveBeenCalledTimes(1);
    off();
    expect(w.__pnvMenuHandles["pnv:restart-engine"]).toBe(false);
  });

  it("picks up a request made before the page was listening", () => {
    w.__pnvMenuRequests = { "pnv:open-tutorials": true };
    const run = vi.fn();
    const off = onMacMenuCommand(MAC_MENU_COMMANDS.openTutorials, run);
    expect(run).toHaveBeenCalledTimes(1);
    off();
  });

  it("passes on which one of a list was chosen", () => {
    const run = vi.fn();
    const off = onMacMenuCommand(MAC_MENU_COMMANDS.openRecent, run);
    w.__pnvMenuRequests = { [MAC_MENU_COMMANDS.openRecent]: "/models/a.py" };
    window.dispatchEvent(new CustomEvent(MAC_MENU_COMMANDS.openRecent));
    expect(run).toHaveBeenCalledWith("/models/a.py");
    expect(w.__pnvMenuDeclined[MAC_MENU_COMMANDS.openRecent]).toBe(false);
    off();
  });

  it("says when it wants the app to do the native thing this once", () => {
    let inTextField = true;
    const off = onMacMenuCommand(MAC_MENU_COMMANDS.undo, () => (inTextField ? false : undefined));
    const send = () => {
      w.__pnvMenuRequests = { [MAC_MENU_COMMANDS.undo]: true };
      window.dispatchEvent(new CustomEvent(MAC_MENU_COMMANDS.undo));
      return w.__pnvMenuDeclined[MAC_MENU_COMMANDS.undo];
    };
    expect(send()).toBe(true);
    inTextField = false;
    expect(send()).toBe(false);
    off();
  });
});
