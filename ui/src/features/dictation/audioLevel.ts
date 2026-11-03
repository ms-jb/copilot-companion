// Reads the microphone's level for the recording meter. The stream stays in the page: it feeds an
// analyser and is never recorded, stored or sent anywhere.
import { canMeterAudio, rmsLevel } from "./levelMeter";

export interface AudioLevelDeps {
  getUserMedia: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  createContext: () => AudioContext;
  requestFrame: (callback: () => void) => number;
  cancelFrame: (handle: number) => void;
}

/** Starts metering; the returned function stops it and releases the microphone at once. */
export function startAudioLevel(
  onLevel: (level: number) => void,
  deps: AudioLevelDeps,
  onUnavailable: () => void = () => {},
): () => void {
  let stopped = false;
  let stream: MediaStream | null = null;
  let context: AudioContext | null = null;
  let frame: number | null = null;

  const release = () => {
    if (frame !== null) deps.cancelFrame(frame);
    frame = null;
    for (const track of stream?.getTracks() ?? []) track.stop();
    stream = null;
    void context?.close().catch(() => {});
    context = null;
  };

  deps
    .getUserMedia({ audio: true })
    .then((opened) => {
      // Stopped while the browser was asking: give the microphone straight back.
      if (stopped) {
        for (const track of opened.getTracks()) track.stop();
        return;
      }
      stream = opened;
      context = deps.createContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      context.createMediaStreamSource(opened).connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      const read = () => {
        if (stopped) return;
        analyser.getByteTimeDomainData(samples);
        onLevel(rmsLevel(samples));
        frame = deps.requestFrame(read);
      };
      read();
    })
    .catch(() => {
      if (!stopped) onUnavailable();
    });

  return () => {
    stopped = true;
    release();
  };
}

/** The browser's own implementations, or null where metering the microphone isn't safe. */
export function browserAudioLevelDeps(): AudioLevelDeps | null {
  if (typeof window === "undefined") return null;
  const media = navigator.mediaDevices;
  const Context =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  const ios =
    /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (
    !Context ||
    !canMeterAudio({
      finePointer: window.matchMedia("(pointer: fine)").matches,
      ios,
      hasGetUserMedia: typeof media?.getUserMedia === "function",
    })
  ) {
    return null;
  }
  return {
    getUserMedia: (constraints) => media.getUserMedia(constraints),
    createContext: () => new Context(),
    requestFrame: (callback) => window.requestAnimationFrame(callback),
    cancelFrame: (handle) => window.cancelAnimationFrame(handle),
  };
}
