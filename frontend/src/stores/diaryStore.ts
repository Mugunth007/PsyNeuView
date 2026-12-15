/**
 * The diary (#616): a record of how a model was built, kept while the user
 * records. Off until the user starts a session (File ▸ Start diary
 * session…): starting one is the consent, and the Recording pill shows for
 * as long as it lasts.
 *
 * The backend keeps it (app/services/notebook.py), in ~/.psyneuview/notebook,
 * never in the project folder. The page sends the entries
 * (utils/diaryRecorder.ts): open, save, run, error, and the user's notes.
 * Pause records nothing until Resume.
 *
 * A course session (#741) is the same with a course and an assignment name,
 * and the assignment's choice of what is recorded. The assistant is off while
 * one is active (the backend refuses it). Once stopped, the student reads the
 * whole record (HandInDialog), may add notes, and exports the hand-in zip.
 *
 * Off on the shared hosted PsyNeuView, as Versions are.
 */

import { create } from "zustand";
import { useModelStore } from "./modelStore";

export const DIARY_HOSTED_NOTE = "The diary isn't available on the shared hosted PsyNeuView.";

/** What a course session can record (#741). Notes always are. */
export type CourseKind = "save" | "run" | "error" | "note" | "open" | "edit";

export interface CourseInfo {
  course: string;
  assignment: string;
  record: CourseKind[];
}

/** The hand-in as it would be exported now (#741): every file, in full. */
export interface HandIn {
  filename: string;
  /** Names this preview: only what was shown is exported. */
  digest: string;
  /** False until the session is stopped. */
  ready: boolean;
  files: { name: string; bytes: number; text: string }[];
  /** Saves whose code holds a home folder, which the hand-in writes as ~. */
  hidden_homes: { entry: number; file: string; lines: string }[];
}

export interface DiaryActive {
  id: string;
  title: string;
  theme: string | null;
  /** Seconds since the epoch. */
  started_at: number;
  paused: boolean;
  entries: number;
  /** A course session's names and choices; null or absent for a diary. */
  course?: CourseInfo | null;
}

export type DiaryEntryKind = "open" | "save" | "run" | "error" | "note" | "edit";

export interface DiaryRecord {
  type: "entry" | "event";
  kind: DiaryEntryKind | "start" | "pause" | "resume" | "stop";
  at: number;
  file_path?: string;
  message?: string;
  line?: number;
  text?: string;
  /** A note's origin (#617): typed unless marked spoken. */
  source?: "typed" | "spoken";
  spoken?: boolean;
  engine?: string;
  checkpoint?: string;
  code_missing?: string;
  lines?: number;
  summary?: { composition?: string; num_trials?: number; outputs?: string[]; execution_mode?: string };
}

export interface DiarySessionSummary {
  id: string;
  title: string;
  theme: string | null;
  started_at: number;
  recording: boolean;
  entries: number;
  course?: CourseInfo | null;
}

/** A note's origin: typed, or spoken through #617's dictation. */
export interface NoteOrigin {
  spoken?: boolean;
  /** Which speech engine, as the diary names it ("Apple speech"). */
  engine?: string;
}

interface DiaryState {
  loaded: boolean;
  /** False on the shared hosted PsyNeuView. */
  available: boolean;
  /** Where the diary is kept. */
  folder: string;
  active: DiaryActive | null;
  /** File ▸ Start diary session… */
  startOpen: boolean;
  /** File ▸ Start course session… */
  courseOpen: boolean;
  /** The course session being reviewed to hand in, or null. */
  handInId: string | null;
  /** File ▸ Diary…, or a press on the Recording pill. */
  panelOpen: boolean;
  /** The session the panel shows: the active one, or the one just stopped. */
  shownId: string | null;
  /** Bumped when an entry is recorded, so the panel re-reads. */
  revision: number;
  load: () => Promise<void>;
  start: (title: string, theme?: string) => Promise<void>;
  startCourse: (course: CourseInfo) => Promise<void>;
  /** The hand-in of `id` as it would be exported now. Throws with the reason. */
  loadHandIn: (id: string) => Promise<HandIn>;
  /** A note added to a stopped course session, in review. */
  addReviewNote: (id: string, text: string, origin?: NoteOrigin) => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  stop: () => Promise<string | null>;
  /** Send an entry; true when it was recorded. Never throws. */
  send: (kind: DiaryEntryKind, body: Record<string, unknown>) => Promise<boolean>;
  addNote: (text: string, origin?: NoteOrigin) => Promise<void>;
  setStartOpen: (open: boolean) => void;
  setCourseOpen: (open: boolean) => void;
  openHandIn: (id: string) => void;
  closeHandIn: () => void;
  openPanel: (sessionId?: string | null) => void;
  closePanel: () => void;
}

async function readJson(resp: Response) {
  if (!resp.ok) {
    let detail = resp.statusText;
    try {
      detail = (await resp.json()).detail ?? detail;
    } catch {
      // keep the status text
    }
    throw new Error(String(detail));
  }
  return resp.json();
}

function post(url: string, body?: unknown): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export const useDiaryStore = create<DiaryState>((set, get) => {
  const apply = (data: { available?: boolean; folder?: string; active?: DiaryActive | null }) =>
    set({
      loaded: true,
      available: data.available !== false,
      folder: data.folder ?? get().folder,
      active: data.active ?? null,
    });

  return {
    loaded: false,
    available: true,
    folder: "",
    active: null,
    startOpen: false,
    courseOpen: false,
    handInId: null,
    panelOpen: false,
    shownId: null,
    revision: 0,

    load: async () => {
      try {
        apply(await readJson(await fetch("/api/diary")));
      } catch {
        // Unknown means not recording: the default, and the safe side.
      }
    },

    start: async (title, theme) => {
      const data = await readJson(await post("/api/diary/start", { title, theme: theme || null }));
      apply(data);
      set({ shownId: data.active?.id ?? null });
    },

    startCourse: async (course) => {
      const data = await readJson(await post("/api/diary/start", { course }));
      apply(data);
      set({ shownId: data.active?.id ?? null });
    },

    loadHandIn: async (id) => readJson(await fetch(`/api/diary/handin?id=${encodeURIComponent(id)}`)),

    addReviewNote: async (id, text, origin) => {
      await readJson(
        await post("/api/diary/review-note", {
          id,
          text,
          source: origin?.spoken ? "spoken" : "typed",
          ...(origin?.spoken && origin.engine ? { engine: origin.engine } : {}),
        }),
      );
      set((s) => ({ revision: s.revision + 1 }));
    },

    pause: async () => apply(await readJson(await post("/api/diary/pause"))),
    resume: async () => apply(await readJson(await post("/api/diary/resume"))),

    stop: async () => {
      const data = await readJson(await post("/api/diary/stop"));
      apply(data);
      set((s) => ({ shownId: data.stopped ?? s.shownId, revision: s.revision + 1 }));
      return data.stopped ?? null;
    },

    send: async (kind, body) => {
      const { active, available } = get();
      // Nothing leaves the page while no session is recorded, or while paused.
      if (!available || !active || active.paused) return false;
      // Nor what this session doesn't record (the backend checks again, #741).
      if (active.course ? !active.course.record.includes(kind) : kind === "edit") return false;
      try {
        const resp = await post("/api/diary/entries", { kind, ...body });
        if (!resp.ok) return false;
        const data = await resp.json();
        if (data.recorded) {
          set((s) => ({
            active: s.active ? { ...s.active, entries: s.active.entries + 1 } : s.active,
            revision: s.revision + 1,
          }));
        } else if (data.reason === "off" || data.reason === "paused") {
          // Another window stopped or paused it: catch up.
          void get().load();
        }
        return !!data.recorded;
      } catch {
        return false;
      }
    },

    addNote: async (text, origin) => {
      const { active } = get();
      if (!active) throw new Error("No diary session is being recorded.");
      if (active.paused) throw new Error("The diary is paused. Resume to add a note.");
      const filePath = useModelStore.getState().filePath;
      const data = await readJson(
        await post("/api/diary/entries", {
          kind: "note",
          text,
          ...(filePath ? { file_path: filePath } : {}),
          source: origin?.spoken ? "spoken" : "typed",
          ...(origin?.spoken && origin.engine ? { engine: origin.engine } : {}),
        }),
      );
      if (!data.recorded) {
        await get().load();
        throw new Error(data.reason === "paused" ? "The diary is paused. Resume to add a note." : "No diary session is being recorded.");
      }
      set((s) => ({
        active: s.active ? { ...s.active, entries: s.active.entries + 1 } : s.active,
        revision: s.revision + 1,
      }));
    },

    setStartOpen: (startOpen) => set({ startOpen }),
    setCourseOpen: (courseOpen) => set({ courseOpen }),
    openHandIn: (handInId) => set({ handInId, panelOpen: false }),
    closeHandIn: () => set({ handInId: null }),
    openPanel: (sessionId = null) => set((s) => ({ panelOpen: true, shownId: sessionId ?? s.active?.id ?? s.shownId })),
    closePanel: () => set({ panelOpen: false }),
  };
});
