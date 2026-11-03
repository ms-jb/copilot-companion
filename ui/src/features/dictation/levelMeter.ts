// The recording meter's pure math. The level only drives a picture: no audio is kept or sent.

/** Dots in the meter; the newest level is the rightmost. */
export const METER_DOTS = 24;

/** Root-mean-square of a byte time-domain frame (128 is silence), 0 to 1. */
export function rmsLevel(frame: ArrayLike<number>): number {
  if (frame.length === 0) return 0;
  let sum = 0;
  for (let index = 0; index < frame.length; index += 1) {
    const centered = (frame[index]! - 128) / 128;
    sum += centered * centered;
  }
  return Math.min(1, Math.sqrt(sum / frame.length));
}

/** Appends `level` and keeps the newest `size`; the first frames are quiet. */
export function pushLevel(history: readonly number[], level: number, size = METER_DOTS): number[] {
  const next = [...history, level];
  return next.length > size
    ? next.slice(next.length - size)
    : [...Array.from({ length: size - next.length }, () => 0), ...next];
}

/** Speech sits well below full scale, so a square root spreads it over the dots' height. */
export function dotScale(level: number): number {
  return Math.min(1, Math.sqrt(Math.max(0, level)) * 1.6);
}

/**
 * Stand-in level when the microphone can't be metered beside the recognizer (phones): a pulse
 * whenever new words arrive, easing back to quiet.
 */
export function activityLevel(previous: number, heardNow: boolean): number {
  return heardNow ? Math.max(previous, 0.6) : previous * 0.86;
}

export interface MeterEnvironment {
  finePointer: boolean;
  ios: boolean;
  hasGetUserMedia: boolean;
}

/**
 * True where a second microphone stream is safe: a desktop browser. iOS Safari lets only one
 * capture use the microphone, and a phone's recognizer must keep it.
 */
export function canMeterAudio(env: MeterEnvironment): boolean {
  return env.hasGetUserMedia && env.finePointer && !env.ios;
}
