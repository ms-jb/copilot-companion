import { expect, it, vi } from "vite-plus/test";
import type { Recognizer } from "../../ui/src/features/dictation/browserRecognition";
import {
  composePending,
  dictationReducer,
  IDLE_DICTATION,
  type DictationEvent,
  type DictationState,
} from "../../ui/src/features/dictation/model";
import { createDictationSession } from "../../ui/src/features/dictation/session";

class FakeRecognizer implements Recognizer {
  static last: FakeRecognizer;
  continuous = false;
  interimResults = false;
  lang = "";
  onaudiostart: Recognizer["onaudiostart"] = null;
  onresult: Recognizer["onresult"] = null;
  onerror: Recognizer["onerror"] = null;
  onend: Recognizer["onend"] = null;
  aborted = 0;
  constructor() {
    FakeRecognizer.last = this;
  }
  start = () => {};
  stop = () => this.onend?.();
  abort = () => {
    this.aborted += 1;
    this.onend?.();
  };
  say(...parts: [string, boolean][]) {
    this.onresult?.({
      resultIndex: 0,
      results: parts.map(([transcript, isFinal]) => ({ isFinal, 0: { transcript } })),
    });
  }
}

function setup() {
  let state: DictationState = IDLE_DICTATION;
  const events: DictationEvent[] = [];
  const onText = vi.fn();
  const session = createDictationSession({
    Make: FakeRecognizer,
    language: "en-US",
    dispatch: (event) => {
      events.push(event);
      state = dictationReducer(state, event);
    },
    onText,
    now: () => 100,
  });
  session.start();
  const mic = FakeRecognizer.last;
  mic.onaudiostart?.();
  return { session, mic, onText, events, state: () => state };
}

it("keeps final phrases out of the draft until the reader confirms, then hands them over once", () => {
  const { session, mic, onText, state } = setup();
  expect(state()).toMatchObject({ phase: "recording", startedAt: 100 });
  mic.say(["hello there", true]);
  mic.say(["how are you", false]);
  expect(onText).not.toHaveBeenCalled();
  expect(state().interim).toBe("hello there. how are you");
  session.confirm();
  expect(onText).toHaveBeenCalledExactlyOnceWith("hello there. how are you");
  expect(state()).toEqual(IDLE_DICTATION);
  session.confirm();
  expect(onText).toHaveBeenCalledTimes(1);
});

it("cancel discards everything heard, releases the microphone and adds nothing", () => {
  const { session, mic, onText, state } = setup();
  mic.say(["first", true]);
  mic.say(["second", false]);
  session.cancel();
  expect(onText).not.toHaveBeenCalled();
  expect(mic.aborted).toBe(1);
  expect(state()).toEqual(IDLE_DICTATION);
  expect(session.capturing()).toBe(false);
  // Late results from the recognizer after the cancel are ignored.
  mic.say(["late", true]);
  session.confirm();
  expect(onText).not.toHaveBeenCalled();
});

it("returns what was heard, interim words included, for a message being sent", () => {
  const { session, mic, onText } = setup();
  mic.say(["fix the", true]);
  mic.say(["build", false]);
  expect(session.finishForSend()).toBe("fix the. build");
  expect(onText).not.toHaveBeenCalled();
  expect(session.finishForSend()).toBe("");
});

it("makes edited words the draft's: they are neither added twice nor discarded by a cancel", () => {
  const { session, mic, onText, state } = setup();
  mic.say(["alpha", true]);
  mic.say(["beta", false]);
  session.absorb();
  expect(state().interim).toBe("");
  // The segment that was in flight comes back final: it is already in the draft.
  mic.say(["beta", true]);
  mic.say(["gamma", true]);
  session.confirm();
  expect(onText).toHaveBeenCalledExactlyOnceWith("gamma");

  const second = setup();
  second.mic.say(["alpha", true]);
  second.session.absorb();
  // Nothing was in flight, so the next phrase is new speech and must not be skipped.
  second.mic.say(["delta", true]);
  second.session.cancel();
  expect(second.onText).not.toHaveBeenCalled();
  void state;
});

it("keeps what was heard when the recognizer ends on its own or fails", () => {
  const { mic, onText, state } = setup();
  mic.say(["almost done", true]);
  mic.onerror?.({ error: "network" });
  expect(onText).toHaveBeenCalledExactlyOnceWith("almost done");
  expect(state().phase).toBe("idle");
  expect(state().problem).toContain("speech service");
});

it("tells nobody after the page is gone", () => {
  const { session, mic, onText, events } = setup();
  mic.say(["bye", true]);
  const seen = events.length;
  session.dispose();
  expect(mic.aborted).toBe(1);
  session.confirm();
  expect(onText).not.toHaveBeenCalled();
  expect(events).toHaveLength(seen);
});

it("composes pending words with a full stop between phrases", () => {
  expect(composePending([], "")).toBe("");
  expect(composePending([], "only interim")).toBe("only interim");
  expect(composePending(["one", "two"], "three")).toBe("one. two. three");
  expect(composePending(["Really?"], "yes")).toBe("Really? yes");
});
