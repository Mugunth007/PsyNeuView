import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAC_MENU_COMMANDS } from "./macMenuCommands";
import {
  macMenuItemEnabled,
  resetMacMenuState,
  setMacMenuItem,
  setMacMenuModal,
  setMacMenuPart,
  type MacMenuState,
} from "./macMenuState";

const settle = () => new Promise((r) => setTimeout(r, 0));
let sent: MacMenuState[];
let posts: number;
const last = () => sent[sent.length - 1];
let answer: () => Promise<unknown>;

function withApp() {
  vi.stubGlobal("window", {
    webkit: {
      messageHandlers: {
        pnvSettings: {
          postMessage: (body: { op: string; state: MacMenuState }) => {
            expect(body.op).toBe("menuState");
            posts += 1;
            sent.push(body.state);
            return answer();
          },
        },
      },
    },
  });
}

describe("what the Mac app's native menus show (PsyNeuView-MacApp#110)", () => {
  beforeEach(() => {
    sent = [];
    posts = 0;
    answer = async () => ({ ok: true });
    resetMacMenuState();
    withApp();
  });

  it("tells the app once for changes made together, and not at all for no change", async () => {
    setMacMenuItem(MAC_MENU_COMMANDS.save, { enabled: true, keys: "Mod+s" });
    setMacMenuItem(MAC_MENU_COMMANDS.toggleGraph, { enabled: true, checked: true });
    setMacMenuPart({ unsaved: "model.py" });
    await settle();
    expect(sent).toHaveLength(1);
    expect(sent[0].items["pnv:menu-save"]).toEqual({ enabled: true, keys: "Mod+s" });
    expect(sent[0].unsaved).toBe("model.py");
    setMacMenuItem(MAC_MENU_COMMANDS.save, { enabled: true, keys: "Mod+s" });
    await settle();
    expect(sent).toHaveLength(1);
  });

  it("offers none of the page's commands behind a modal dialog, and all again after", async () => {
    setMacMenuItem(MAC_MENU_COMMANDS.newModel, { enabled: true });
    setMacMenuPart({ recent: [{ which: "/a.py", title: "a.py" }] });
    setMacMenuModal(true);
    await settle();
    expect(last().items["pnv:menu-new-model"]!.enabled).toBe(false);
    expect(last().recent).toEqual([]);
    expect(macMenuItemEnabled(MAC_MENU_COMMANDS.newModel)).toBe(false);
    setMacMenuModal(false);
    await settle();
    expect(last().items["pnv:menu-new-model"]!.enabled).toBe(true);
    expect(last().recent).toHaveLength(1);
  });

  it("an item taken off the menu isn't sent, and can't run", async () => {
    setMacMenuItem(MAC_MENU_COMMANDS.resetModel, { enabled: true, title: "Reset This Demo Model" });
    setMacMenuItem(MAC_MENU_COMMANDS.resetModel, null);
    setMacMenuItem(MAC_MENU_COMMANDS.save, { enabled: false });
    await settle();
    expect(Object.keys(last().items)).toEqual(["pnv:menu-save"]);
    expect(macMenuItemEnabled(MAC_MENU_COMMANDS.resetModel)).toBe(false);
  });

  it("asks an app that doesn't know the message only once", async () => {
    answer = async () => {
      throw new Error("pnvSettings: unknown op 'menuState'");
    };
    setMacMenuItem(MAC_MENU_COMMANDS.save, { enabled: false });
    await settle();
    setMacMenuItem(MAC_MENU_COMMANDS.save, { enabled: true });
    await settle();
    expect(posts).toBe(1);
  });

  it("sends nothing in a browser", async () => {
    vi.stubGlobal("window", {});
    setMacMenuItem(MAC_MENU_COMMANDS.save, { enabled: true });
    await settle();
    expect(posts).toBe(0);
  });
});
