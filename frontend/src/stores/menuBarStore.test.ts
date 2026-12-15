import { beforeEach, describe, expect, it } from "vitest";

import { MENU_BAR_ORDER, neighbourMenu, useMenuBarStore } from "./menuBarStore";

describe("the toolbar's menu bar (#712)", () => {
  beforeEach(() => useMenuBarStore.setState({ open: null }));

  it("runs PsyNeuView, File, Edit, View, Tutorials, Help, left to right (#729)", () => {
    expect(MENU_BAR_ORDER).toEqual(["app", "file", "edit", "view", "tutorials", "help"]);
  });

  it("moves along the bar with Left and Right, wrapping at either end", () => {
    expect(neighbourMenu("file", 1)).toBe("edit");
    expect(neighbourMenu("view", -1)).toBe("edit");
    expect(neighbourMenu("help", 1)).toBe("app");
    expect(neighbourMenu("app", -1)).toBe("help");
    expect(neighbourMenu("file", -1)).toBe("app");
  });

  it("keeps one menu open at a time", () => {
    const { setOpen } = useMenuBarStore.getState();
    setOpen("file");
    setOpen("view");
    expect(useMenuBarStore.getState().open).toBe("view");
  });

  it("closes a menu only if it is the open one, so a late close never shuts the next", () => {
    const { setOpen, close } = useMenuBarStore.getState();
    setOpen("edit");
    close("file");
    expect(useMenuBarStore.getState().open).toBe("edit");
    close("edit");
    expect(useMenuBarStore.getState().open).toBeNull();
  });
});
