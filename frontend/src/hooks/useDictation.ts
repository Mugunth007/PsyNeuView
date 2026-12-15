/**
 * Press-to-talk dictation into any text box (#617).
 *
 * The generic half of voice input: give it the box's value and setter, and
 * it puts what is said after whatever the box already holds, with PsyNeuLink
 * names written as in code, as the words arrive. The text stays an ordinary,
 * editable value: nothing is sent or used until the user does so, and no
 * audio is kept. `DictateButton` is the usual way to use it; a box that wants
 * its own control can use this directly.
 *
 * Only one box listens at a time. Listening stops on release (or a second
 * click), Escape, the page being hidden, or the box going away.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { useVoiceInputStore, voiceInputShown } from "@/stores/voiceInputStore";
import { buildNameDictionary, correctPnlNames } from "@/utils/dictation/pnlNames";
import { ALL_PNL_DEFS } from "@/constants/pnlTypes";

export interface DictationOptions {
  value: string;
  onChange: (value: string) => void;
  /** More names to write as in code: the open model's, say. */
  extraNames?: readonly string[];
}

export type DictationPhase = "idle" | "starting" | "listening" | "stopping";

export interface Dictation {
  /** Voice input is on and this deployment may offer it: show the control. */
  shown: boolean;
  /** An on-device engine is ready here. */
  available: boolean;
  /** Why not, in words for a tooltip, when shown but not available. */
  unavailableReason: string | null;
  phase: DictationPhase;
  /** What went wrong with the last dictation, for the status line. */
  error: string | null;
  /** A System Settings link that would fix `error`. */
  errorSettingsURL: string | null;
  start: () => void;
  stop: () => void;
  toggle: () => void;
}

/** The PsyNeuLink names the engine may be told to expect (Apple's `contextualStrings`). */
const CATALOG_HINTS = ALL_PNL_DEFS.map((d) => d.type).filter((t) => /[a-z][A-Z]/.test(t));

export function useDictation({ value, onChange, extraNames }: DictationOptions): Dictation {
  const owner = useId();
  const enabled = useVoiceInputStore((s) => s.enabled);
  const hosted = useVoiceInputStore((s) => s.hosted);
  const engine = useVoiceInputStore((s) => s.engine);
  const unavailable = useVoiceInputStore((s) => s.unavailable);
  const checked = useVoiceInputStore((s) => s.checked);
  const check = useVoiceInputStore((s) => s.check);
  const listeningOwner = useVoiceInputStore((s) => s.listeningOwner);
  const setListeningOwner = useVoiceInputStore((s) => s.setListeningOwner);

  const [phase, setPhase] = useState<DictationPhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [errorSettingsURL, setErrorSettingsURL] = useState<string | null>(null);

  // Ask once which engine there is, only when voice input is on.
  useEffect(() => {
    if (enabled && !checked) void check();
  }, [enabled, checked, check]);

  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  /** Bumped per dictation, so a late callback from an earlier one is ignored. */
  const runRef = useRef(0);

  const extraKey = (extraNames ?? []).join("\u0000");
  // Rebuilt only when the names change, not on every new array.
  const dictionary = useMemo(() => buildNameDictionary(extraNames ?? []), [extraKey]);

  const shown = voiceInputShown({ enabled, hosted });
  const available = shown && !!engine;

  const finish = useCallback(() => {
    setPhase("idle");
    if (useVoiceInputStore.getState().listeningOwner === owner) setListeningOwner(null);
  }, [owner, setListeningOwner]);

  const start = useCallback(() => {
    if (!engine || !shown || phaseRef.current !== "idle") return;
    const run = ++runRef.current;
    // What the box held before: the words go after it, on the same line.
    const before = valueRef.current;
    const join = before && !/\s$/.test(before) ? " " : "";
    setError(null);
    setErrorSettingsURL(null);
    setPhase("starting");
    phaseRef.current = "starting";
    setListeningOwner(owner);
    let heard = false;
    void engine
      .start(
        {
          onText: (text) => {
            if (runRef.current !== run) return;
            heard = heard || !!text;
            onChangeRef.current(before + (text ? join + correctPnlNames(text, dictionary) : ""));
          },
          onEnd: (why) => {
            if (runRef.current !== run) return;
            if (why) setError(why);
            else if (!heard) setError("Nothing was heard.");
            finish();
          },
        },
        [...CATALOG_HINTS, ...(extraNames ?? [])],
      )
      .then((result) => {
        if (runRef.current !== run) return;
        if (!result.ok) {
          setError(result.message);
          setErrorSettingsURL(result.settingsURL ?? null);
          finish();
          return;
        }
        // Released before the engine was ready: stop as soon as it is.
        if (phaseRef.current === "stopping") engine.stop();
        else setPhase("listening");
      });
  }, [engine, shown, owner, dictionary, extraNames, finish, setListeningOwner]);

  const stop = useCallback(() => {
    if (!engine) return;
    if (phaseRef.current === "listening") {
      setPhase("stopping");
      engine.stop();
    } else if (phaseRef.current === "starting") {
      setPhase("stopping");
      phaseRef.current = "stopping";
    }
  }, [engine]);

  const toggle = useCallback(() => {
    if (phaseRef.current === "idle") start();
    else stop();
  }, [start, stop]);

  const active = phase !== "idle";

  // Another box started listening: this one stops.
  useEffect(() => {
    if (active && listeningOwner && listeningOwner !== owner) stop();
  }, [active, listeningOwner, owner, stop]);

  // Escape stops, before anything else takes it; so does hiding the page.
  // (Not the window losing focus: macOS's permission prompt takes it.)
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      stop();
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") stop();
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [active, stop]);

  // The box emptied while listening (the message was sent, say): that ends
  // the dictation, and nothing more is written into the box.
  useEffect(() => {
    if (value === "" && phaseRef.current !== "idle" && phaseRef.current !== "starting") {
      runRef.current++;
      engine?.cancel();
      finish();
    }
  }, [value, engine, finish]);

  // The box going away closes the microphone and drops what was heard.
  const engineRef = useRef(engine);
  engineRef.current = engine;
  useEffect(
    () => () => {
      if (phaseRef.current !== "idle") {
        runRef.current++;
        engineRef.current?.cancel();
        if (useVoiceInputStore.getState().listeningOwner === owner) useVoiceInputStore.getState().setListeningOwner(null);
      }
    },
    [owner],
  );

  return {
    shown,
    available,
    unavailableReason: shown && checked && !engine ? (unavailable?.message ?? "Voice input isn't available here.") : null,
    phase,
    error,
    errorSettingsURL,
    start,
    stop,
    toggle,
  };
}
