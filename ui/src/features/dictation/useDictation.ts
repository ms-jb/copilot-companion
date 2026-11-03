import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { browserRecognizer } from "./browserRecognition";
import { dictationReducer, IDLE_DICTATION, type DictationState } from "./model";
import { watchPageExit } from "./page-exit";
import { createDictationSession, type DictationSession } from "./session";

const MAX_DURATION_MS = 5 * 60_000;

export interface Dictation {
  state: DictationState;
  engine: "browser" | null;
  /** This browser has no speech recognition: the microphone is shown but cannot start. */
  unsupported: boolean;
  /** Starts listening; while listening it confirms, like the check. */
  toggle: () => void;
  /** Ends listening and adds everything heard to the draft. */
  confirm: () => void;
  /** Ends listening and throws away everything heard that isn't in the draft yet. */
  cancel: () => void;
  dismiss: () => void;
  /** Ends listening and returns what was heard, for a message being sent. */
  finishForSend: () => string;
  /** The reader edited the dimmed words: they are the draft's now. */
  absorbInterim: () => void;
}

/**
 * Browser-managed speech only: no recordings, host requests, keys or automatic sends. Words heard
 * wait in `state.interim` (shown dimmed after the draft) and reach the draft only when the reader
 * confirms, sends, or listening ends on its own; cancelling drops them. The work is in
 * `createDictationSession`.
 */
export function useDictation({
  onText,
  enabled,
}: {
  /** Receives everything heard in one recording once it is confirmed. */
  onText: (text: string) => void;
  enabled: boolean;
}): Dictation {
  const [state, dispatch] = useReducer(dictationReducer, IDLE_DICTATION);
  const Make = useMemo(browserRecognizer, []);
  const session = useRef<DictationSession | null>(null);
  const latest = useRef(onText);
  latest.current = onText;

  useEffect(() => {
    if (!Make) return;
    const opened = createDictationSession({
      Make,
      language: navigator.language || "en-US",
      dispatch,
      onText: (text) => latest.current(text),
    });
    session.current = opened;
    return () => {
      opened.dispose();
      session.current = null;
    };
  }, [Make]);

  const confirm = useCallback(() => session.current?.confirm(), []);
  const cancel = useCallback(() => session.current?.cancel(), []);
  const toggle = () => {
    if (session.current?.capturing()) return confirm();
    if (enabled) session.current?.start();
  };

  const active = state.phase !== "idle";
  useEffect(() => {
    if (!enabled && session.current?.capturing()) confirm();
  }, [enabled, confirm]);
  useEffect(() => {
    if (!active) return;
    const timeout = setTimeout(confirm, MAX_DURATION_MS);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      confirm();
    };
    window.addEventListener("keydown", onKey, true);
    const unwatch = watchPageExit({ document, window }, confirm);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener("keydown", onKey, true);
      unwatch();
    };
  }, [active, confirm]);

  return {
    state,
    engine: Make ? "browser" : null,
    unsupported: !Make,
    toggle,
    confirm,
    cancel,
    dismiss: () => dispatch({ type: "dismiss" }),
    finishForSend: () => session.current?.finishForSend() ?? "",
    absorbInterim: () => session.current?.absorb(),
  };
}
