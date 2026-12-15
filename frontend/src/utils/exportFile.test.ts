import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNotificationStore } from "@/stores/notificationStore";
import { exportAndTell } from "./exportAndTell";
import { cleanFileName, exportFile, ExportUnsupported } from "./exportFile";

/** Node has no page: just enough of one for a link. */
const w: any = {};
let events: string[];
let blobs: Blob[];

/** The app's half: answers `export`, then `exportResult`. */
function app(answer: (body: any) => unknown) {
  w.webkit = {
    messageHandlers: {
      pnvFile: {
        postMessage: async (body: any) => {
          events.push(body.op);
          return answer(body);
        },
      },
    },
  };
}

const notices = () => useNotificationStore.getState().notifications.map((n) => `${n.type}: ${n.message}`);

beforeEach(() => {
  events = [];
  blobs = [];
  useNotificationStore.getState().clearAll();
  URL.createObjectURL = vi.fn((b: Blob) => (blobs.push(b), "blob:test"));
  URL.revokeObjectURL = vi.fn(() => void events.push("revoked"));
  vi.stubGlobal("window", w);
  vi.stubGlobal("document", {
    createElement: () => ({
      download: "",
      click() {
        events.push(`click ${this.download}`);
      },
      remove() {},
    }),
    body: { appendChild() {} },
  });
  vi.useFakeTimers();
});
afterEach(() => {
  delete w.webkit;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("exportFile", () => {
  it("is an ordinary download in a browser", async () => {
    expect(await exportFile("a.csv", "1,2", "text/csv")).toEqual({ status: "downloaded", name: "a.csv" });
    expect(events).toEqual(["click a.csv"]);
    expect(blobs[0].type).toBe("text/csv");
  });

  it("clicks only once the Mac app is ready, and keeps the contents until it is done", async () => {
    app((b) => (b.op === "export" ? { ready: true } : { saved: true, name: "b.csv", folder: "~/Runs", path: "/Users/me/Runs/b.csv" }));
    const out = await exportFile("a.csv", "1,2", "text/csv");
    expect(out).toEqual({ status: "saved", name: "b.csv", folder: "~/Runs", path: "/Users/me/Runs/b.csv" });
    expect(events).toEqual(["export", "click a.csv", "exportResult", "revoked"]);
  });

  it("never clicks in an app that would open the file over the page", async () => {
    app((b) => {
      throw new Error(`pnvFile: unknown op '${b.op}'`);
    });
    await expect(exportFile("a.csv", "1,2")).rejects.toBeInstanceOf(ExportUnsupported);
    // An app that answers without knowing the op.
    app(() => ({ path: null }));
    await expect(exportFile("a.csv", "1,2")).rejects.toBeInstanceOf(ExportUnsupported);
    expect(events).toEqual(["export", "export"]);
  });

  it("does nothing while a panel is already asking", async () => {
    app(() => ({ busy: true }));
    expect(await exportFile("a.csv", "1,2")).toEqual({ status: "canceled" });
    expect(events).toEqual(["export"]);
  });
});

describe("exportAndTell", () => {
  it("says where it went, says nothing on Cancel, and says why it failed", async () => {
    app((b) => (b.op === "export" ? { ready: true } : { saved: true, name: "a.csv", folder: "~/Runs", path: "/x" }));
    await exportAndTell("the results", "a.csv", "1");
    expect(notices()).toEqual(["success: Saved a.csv in ~/Runs."]);

    useNotificationStore.getState().clearAll();
    app((b) => (b.op === "export" ? { ready: true } : { canceled: true }));
    expect(await exportAndTell("the results", "a.csv", "1")).toEqual({ status: "canceled" });
    expect(notices()).toEqual([]);

    app((b) => {
      if (b.op === "export") return { ready: true };
      throw new Error("a.csv couldn't be saved in ~/Runs. The disk is full.");
    });
    expect(await exportAndTell("the results", "a.csv", "1")).toBeNull();
    expect(notices()).toEqual(["error: Couldn't export the results: a.csv couldn't be saved in ~/Runs. The disk is full."]);
  });

  it("offers to copy text in an app too old to save it, and not a zip", async () => {
    app(() => ({ path: null }));
    await exportAndTell("the results", "a.csv", "1");
    expect(await exportAndTell("the copy", "a.pnlproject", new Blob(["PK"]))).toEqual({ status: "unsupported" });
    const [text, zip] = useNotificationStore.getState().notifications;
    expect(text.message).toContain("Update the PsyNeuView app to export.");
    expect(text.action?.label).toBe("Copy it instead");
    expect(zip.action).toBeUndefined();
  });
});

describe("cleanFileName", () => {
  it("is never a path, hidden, or misleading", () => {
    expect(cleanFileName("stroop.mdf.yaml")).toBe("stroop.mdf.yaml");
    expect(cleanFileName("../../.zshrc")).toBe("zshrc");
    expect(cleanFileName("C:\\x\\a.csv")).toBe("a.csv");
    expect(cleanFileName("run 10:30.json")).toBe("run 10-30.json");
    expect(cleanFileName(`a${String.fromCodePoint(0x202e)}gnp.csv\n`)).toBe("agnp.csv");
    expect(cleanFileName("..")).toBe("export");
    expect(cleanFileName("")).toBe("export");
    expect(cleanFileName("モデル é.csv")).toBe("モデル é.csv");
  });
});
