import { useEffect, useRef, useState } from "react";
import { browserAudioLevelDeps, startAudioLevel } from "./audioLevel";
import { activityLevel, METER_DOTS, pushLevel } from "./levelMeter";

const FRAME_MS = 60;

/**
 * The meter's dot heights while `active`: the microphone's level where the page may open a second
 * stream, otherwise a pulse for each burst of words (`heardKey` changes whenever the recognizer
 * reports something). Cleans up the stream the moment `active` ends.
 */
export function useLevelHistory(active: boolean, heardKey: string): number[] {
  const [history, setHistory] = useState<number[]>(() => pushLevel([], 0));
  const level = useRef(0);
  const metering = useRef(false);
  const heardSeen = useRef(heardKey);
  const pulse = useRef(false);

  useEffect(() => {
    if (heardSeen.current !== heardKey) {
      heardSeen.current = heardKey;
      pulse.current = true;
    }
  }, [heardKey]);

  useEffect(() => {
    if (!active) {
      level.current = 0;
      setHistory(pushLevel([], 0));
      return;
    }
    const deps = browserAudioLevelDeps();
    metering.current = deps !== null;
    const stopAudio = deps
      ? startAudioLevel(
          (value) => {
            level.current = value;
          },
          deps,
          () => {
            metering.current = false;
          },
        )
      : () => {};
    const timer = setInterval(() => {
      if (!metering.current) {
        level.current = activityLevel(level.current, pulse.current);
        pulse.current = false;
      }
      setHistory((current) => pushLevel(current, level.current));
    }, FRAME_MS);
    return () => {
      clearInterval(timer);
      stopAudio();
    };
  }, [active]);

  return history.length === METER_DOTS ? history : pushLevel(history, 0);
}
