// One dictation's state machine, free of React so it can be tested with a fake recognizer: it
// listens, keeps what was heard apart from the draft, and hands it over only when told to.
import { startRecognition, type Recognition, type RecognizerClass } from "./browserRecognition";
import { composePending, type DictationEvent } from "./model";

export interface DictationSessionOptions {
  Make: RecognizerClass;
  language: string;
  dispatch: (event: DictationEvent) => void;
  /** Everything heard in one recording, once it is confirmed or listening ends by itself. */
  onText: (text: string) => void;
  now?: () => number;
  recognize?: typeof startRecognition;
}

export interface DictationSession {
  /** Starts listening unless it already is. */
  start(): void;
  capturing(): boolean;
  /** Ends listening and gives everything heard to `onText`. */
  confirm(): void;
  /** Ends listening and drops everything heard that isn't in the draft yet. */
  cancel(): void;
  /** Ends listening and returns what was heard, for a message being sent. */
  finishForSend(): string;
  /** The reader edited the dimmed words: they are the draft's now, not this recording's. */
  absorb(): void;
  /** The page is going away: stop listening and tell nobody. */
  dispose(): void;
}

export function createDictationSession(options: DictationSessionOptions): DictationSession {
  const { Make, language, onText, now = Date.now, recognize = startRecognition } = options;
  let capture: Recognition | null = null;
  // Words heard and not in the draft yet; the reducer's `interim` only mirrors them for display.
  let heard: string[] = [];
  let interim = "";
  let skipSegment = false;
  let disposed = false;

  const dispatch = (event: DictationEvent) => {
    if (!disposed) options.dispatch(event);
  };
  const show = () => dispatch({ type: "interim", text: composePending(heard, interim) });
  /** Takes the pending words once: a second call, or a late callback, finds nothing. */
  const drain = () => {
    const text = composePending(heard, interim);
    heard = [];
    interim = "";
    return text;
  };
  const stopCapture = () => {
    const current = capture;
    capture = null;
    skipSegment = false;
    current?.cancel();
    dispatch({ type: "ended" });
  };

  const finishForSend = () => {
    const text = drain();
    stopCapture();
    return text;
  };

  return {
    start() {
      if (capture || disposed) return;
      skipSegment = false;
      heard = [];
      interim = "";
      dispatch({ type: "start", engine: "browser" });
      // The recognizer may fail synchronously, before it returns a handle.
      let ended = false;
      const opened = recognize({
        Make,
        language,
        events: {
          live: () => dispatch({ type: "live", at: now() }),
          interim: (text) => {
            if (skipSegment) return;
            interim = text;
            show();
          },
          committed: (text) => {
            if (skipSegment) {
              skipSegment = false;
              return;
            }
            heard.push(text);
            interim = "";
            show();
          },
          ended: (problem) => {
            ended = true;
            capture = null;
            // The recognizer stopped by itself or failed: what was heard is never lost.
            const text = drain();
            dispatch({ type: "failed", problem });
            if (text && !disposed) onText(text);
          },
        },
      });
      if (!ended) capture = opened;
    },
    capturing: () => capture !== null,
    confirm() {
      const text = finishForSend();
      if (text && !disposed) onText(text);
    },
    cancel() {
      drain();
      stopCapture();
    },
    finishForSend,
    absorb() {
      // Only a segment still being heard can come back as a final phrase: skip that one.
      if (interim) skipSegment = true;
      heard = [];
      interim = "";
      show();
    },
    dispose() {
      disposed = true;
      capture?.cancel();
      capture = null;
    },
  };
}
