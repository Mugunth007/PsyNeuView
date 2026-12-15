/**
 * Every export goes through utils/exportFile.ts (PsyNeuView-MacApp#135). A
 * download started any other way replaces or reloads the page in a Mac app
 * from before #135, and tells the user nothing in a newer one.
 */
import { describe, expect, it } from "vitest";

const sources = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** The ways a page can start a download or write a file. */
const WAYS: [RegExp, string][] = [
  [/createObjectURL/, "URL.createObjectURL"],
  [/\.download\s*=(?!=)/, "a link's .download"],
  [/\sdownload(=|\s*\/?>)/, "a download attribute"],
  [/["'`]download["'`]\s*[,\]]/, 'setAttribute("download")'],
  [/showSaveFilePicker/, "showSaveFilePicker"],
  [/href\s*=\s*[{(]?\s*["'`](data:|blob:)/, "a data: or blob: link"],
];

const startsDownload = (text: string) => {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "");
  return WAYS.filter(([way]) => way.test(code)).map(([, name]) => name);
};

describe("exports", () => {
  it("only the shared helper starts a download", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(300);
    const found = Object.entries(sources)
      .filter(([path]) => path !== "/src/utils/exportFile.ts" && !/\.test\.tsx?$/.test(path))
      .flatMap(([path, text]) => startsDownload(text).map((way) => `${path}: ${way}`));
    expect(found, "use exportAndTell (utils/exportAndTell.ts) instead").toEqual([]);
  });

  it("notices each way of doing it", () => {
    expect(startsDownload(sources["/src/utils/exportFile.ts"])).toEqual(["URL.createObjectURL", "a link's .download"]);
    expect(startsDownload('<a href={x} download="a.csv">')).toHaveLength(1);
    expect(startsDownload("<a href={x} download>")).toHaveLength(1);
    expect(startsDownload('a.setAttribute("download", name)')).toHaveLength(1);
    expect(startsDownload("<a href={`data:text/csv,${x}`}>")).toHaveLength(1);
    expect(startsDownload("// a.download = name\nif (x.download === y) z();")).toEqual([]);
  });
});
