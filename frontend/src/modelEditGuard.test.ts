/**
 * No edit can skip the step that keeps code that isn't saved (#784).
 *
 * The server's edits are made to the file on disk, and their reply replaces
 * the text in the editor. An edit posted on its own loses code that isn't
 * saved, as deleting a node, drawing a connection and adding a node did. So
 * the routes that change the code are named in one place, utils/modelEdit.ts,
 * and asked for only through its `editModel`. Every route of the server's that
 * takes a model is sorted here: a new one fails until it is put in a list.
 */
import { readFileSync, readdirSync, statSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { describe, expect, it } from "vitest";

const SRC = path.dirname(fileURLToPath(import.meta.url));
const ROUTES = readFileSync(path.resolve(SRC, "../../backend/app/api/routes.py"), "utf8");
const EDIT = path.join("utils", "modelEdit.ts");

/** Change the model's code in its file: only through `editModel`. */
const EDITS = [
  "structural-change", "update-param", "update-function-type", "update-labels",
  "rename-port", "rename-node", "add-port", "remove-port", "convert",
];

/** Write a whole file the user asked for by name, not an edit to what the editor holds. */
const WHOLE_FILE = [
  "save-source", "save-project", "save-copy", "import-project", "open-project", "import-mdf", "export-project", "export-mdf",
  "undo-star-convert", // puts back the file as it was before its import line was converted
];

/** Never change the model's code. */
const READS = [
  "edit-mode", "file-exists", "disk-source", "cancel-open", "load", "preview", "sidecar", "save-sidecar",
  "sidecars/list", "sidecars/set-active", "sidecars/create", "sidecars/delete", "sidecars/rename",
  "sidecars/duplicate", "sidecars/reorder", "sidecars/placement", "sidecars/resolve",
  "save-labels", "save-layout", "reference-layout", "input-nodes", "run", "stop-run", "learn",
  "weights/reset", "weights/keep", "weights/save", "weights/saved", "show-graph", "mdf-gaps",
  "learning-calls", "declared-ports", "connection-options", "connection-targets",
  "pnl-source", "pnl-source/protect",
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

const NAMED = new RegExp(`/model/(${EDITS.join("|")})["'\`?]`, "g");
const THROUGH = /editModel\(\s*["'`]\/api$/;

describe("every edit of the model's code keeps what isn't saved (#784)", () => {
  const files = sourceFiles(SRC).map((f) => ({ name: path.relative(SRC, f), text: readFileSync(f, "utf8") }));
  const named = files.flatMap(({ name, text }) =>
    [...text.matchAll(NAMED)].map((m) => ({
      at: `${name}:${text.slice(0, m.index).split("\n").length} ${m[1]}`,
      name,
      through: THROUGH.test(text.slice(Math.max(0, m.index - 60), m.index)),
    })),
  );

  it("asks for an edit only through editModel", () => {
    const around = named.filter((u) => !u.through && u.name !== EDIT && u.name !== path.join("utils", "assistantApply.ts"));
    expect(around.map((u) => u.at)).toEqual([]);
    // Guard against the scan silently matching nothing.
    expect(named.filter((u) => u.through).length).toBeGreaterThan(8);
  });

  it("the Assistant's proposals, several requests as one step, save that code first", () => {
    const text = files.find((f) => f.name === path.join("utils", "assistantApply.ts"))!.text;
    expect(text.indexOf("await saveTypedCode()")).toBeGreaterThan(0);
    expect(text.indexOf("await saveTypedCode()")).toBeLessThan(text.indexOf("await APP_EDIT_APPLIERS["));
  });

  it("sorts every route of the server's that takes a model", () => {
    const routes = [...ROUTES.matchAll(/^@router\.(?:post|put|patch|delete)\("\/model\/([^"]+)"/gm)].map((m) => m[1]);
    expect(routes.length).toBeGreaterThan(40);
    const sorted = new Set([...EDITS, ...WHOLE_FILE, ...READS]);
    expect(routes.filter((r) => !sorted.has(r)), "a new route: does it change the model's code?").toEqual([]);
    expect([...sorted].filter((r) => !routes.includes(r)), "no longer a route").toEqual([]);
  });

  it("modelEdit.ts names the same edits", () => {
    const own = files.find((f) => f.name === EDIT)!.text;
    const type = own.slice(own.indexOf("type ModelEditRoute"), own.indexOf(";", own.indexOf("type ModelEditRoute")));
    expect([...type.matchAll(/\/api\/model\/([\w-]+)/g)].map((m) => m[1]).sort()).toEqual([...EDITS].sort());
  });
});
