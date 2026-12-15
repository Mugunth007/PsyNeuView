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
});
