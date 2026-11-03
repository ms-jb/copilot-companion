import { expect, it, vi } from "vite-plus/test";
import { startAudioLevel, type AudioLevelDeps } from "../../ui/src/features/dictation/audioLevel";
import {
  activityLevel,
  canMeterAudio,
  dotScale,
  METER_DOTS,
  pushLevel,
  rmsLevel,
} from "../../ui/src/features/dictation/levelMeter";

it("measures a frame's level: silence is 0 and a full swing is 1", () => {
  expect(rmsLevel([])).toBe(0);
  expect(rmsLevel(new Uint8Array(64).fill(128))).toBe(0);
  expect(rmsLevel(new Uint8Array([0, 255, 0, 255]))).toBeGreaterThan(0.99);
  expect(rmsLevel(new Uint8Array([128 + 32, 128 - 32]))).toBeCloseTo(0.25, 2);
});

it("keeps the newest levels, rightmost, padded with quiet", () => {
  expect(pushLevel([], 0.5, 4)).toEqual([0, 0, 0, 0.5]);
  expect(pushLevel([0.1, 0.2, 0.3, 0.4], 0.9, 4)).toEqual([0.2, 0.3, 0.4, 0.9]);
  expect(pushLevel([], 0.5)).toHaveLength(METER_DOTS);
});

it("spreads speech over the dots' height and stays within 0 to 1", () => {
  expect(dotScale(0)).toBe(0);
  expect(dotScale(-1)).toBe(0);
  expect(dotScale(0.05)).toBeGreaterThan(0.3);
  expect(dotScale(1)).toBe(1);
});

it("pulses for new words and eases back to quiet", () => {
  expect(activityLevel(0, true)).toBeGreaterThanOrEqual(0.6);
  expect(activityLevel(0.9, true)).toBe(0.9);
  expect(activityLevel(0.5, false)).toBeLessThan(0.5);
});

it("meters the microphone only on a desktop browser with the API", () => {
  const desktop = { finePointer: true, ios: false, hasGetUserMedia: true };
  expect(canMeterAudio(desktop)).toBe(true);
  expect(canMeterAudio({ ...desktop, finePointer: false })).toBe(false);
  expect(canMeterAudio({ ...desktop, ios: true })).toBe(false);
  expect(canMeterAudio({ ...desktop, hasGetUserMedia: false })).toBe(false);
});

function fakes() {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  const analyser = {
    fftSize: 0,
    getByteTimeDomainData: (samples: Uint8Array) => samples.fill(255),
  };
  const close = vi.fn(() => Promise.resolve());
  const context = {
    createAnalyser: () => analyser,
    createMediaStreamSource: () => ({ connect: vi.fn() }),
    close,
  } as unknown as AudioContext;
  let frame: (() => void) | null = null;
  const deps = (open: () => Promise<MediaStream>): AudioLevelDeps => ({
    getUserMedia: open,
    createContext: () => context,
    requestFrame: (callback) => {
      frame = callback;
      return 1;
    },
    cancelFrame: vi.fn(),
  });
  return { track, stream, close, deps, runFrame: () => frame?.() };
}

it("reads levels from the stream and releases everything when stopped", async () => {
  const { track, stream, close, deps, runFrame } = fakes();
  const onLevel = vi.fn();
  const stop = startAudioLevel(
    onLevel,
    deps(() => Promise.resolve(stream)),
  );
  await Promise.resolve();
  expect(onLevel).toHaveBeenCalled();
  runFrame();
  expect(onLevel.mock.calls.length).toBeGreaterThan(1);
  stop();
  expect(track.stop).toHaveBeenCalled();
  expect(close).toHaveBeenCalled();
});

it("gives the microphone straight back when stopped before the browser answers", async () => {
  const { track, stream, deps } = fakes();
  let allow: (value: MediaStream) => void = () => {};
  const onLevel = vi.fn();
  const stop = startAudioLevel(
    onLevel,
    deps(() => new Promise((resolve) => (allow = resolve))),
  );
  stop();
  allow(stream);
  await Promise.resolve();
  await Promise.resolve();
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(onLevel).not.toHaveBeenCalled();
});

it("reports a refused microphone so the meter falls back", async () => {
  const { deps } = fakes();
  const unavailable = vi.fn();
  startAudioLevel(
    vi.fn(),
    deps(() => Promise.reject(new Error("denied"))),
    unavailable,
  );
  await Promise.resolve();
  await Promise.resolve();
  expect(unavailable).toHaveBeenCalledTimes(1);
});
