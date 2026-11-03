import { ActionIcon, Box, Group, VisuallyHidden } from "@mantine/core";
import type { CSSProperties } from "react";
import { CheckIcon } from "../../components/ChatIcons";
import { ComposerTooltip } from "../../components/ComposerIconButton";
import { CONTROL_SIZE } from "../../components/controlSize";
import { dotScale } from "./levelMeter";
import { useLevelHistory } from "./useLevelHistory";
import type { Dictation } from "./useDictation";
import styles from "./Dictation.module.css";

const XIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
    <path
      d="M7 7l10 10M17 7 7 17"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    />
  </svg>
);

/**
 * What the composer's toolbar shows while listening: a dotted level meter, X to cancel and throw
 * away what was heard, and a check to put it in the draft. The Send/Stop button stays beside it.
 */
export function RecordingBar({ dictation }: { dictation: Dictation }) {
  const { state, confirm, cancel } = dictation;
  const listening = state.phase === "recording";
  const levels = useLevelHistory(listening, state.interim);
  return (
    <Group gap="xs" wrap="nowrap" className={styles.bar} data-state={state.phase}>
      <Box className={styles.meter} aria-hidden="true" data-listening={listening || undefined}>
        {levels.map((level, index) => (
          <span
            key={index}
            className={styles.dot}
            style={{ "--level": dotScale(level) } as CSSProperties}
          />
        ))}
      </Box>
      <ComposerTooltip label="Cancel and discard (nothing is added)">
        <ActionIcon
          size={CONTROL_SIZE}
          radius="xl"
          variant="subtle"
          color="gray"
          aria-label="Cancel dictation"
          onClick={cancel}
        >
          <XIcon />
        </ActionIcon>
      </ComposerTooltip>
      <ComposerTooltip label="Add to message (Ctrl+Space)">
        <ActionIcon
          size={CONTROL_SIZE}
          radius="xl"
          variant="filled"
          color="gray"
          className={styles.confirm}
          aria-label="Use dictated text"
          aria-keyshortcuts="Control+Space"
          loading={state.phase === "starting"}
          loaderProps={{ size: 12 }}
          onClick={confirm}
        >
          <CheckIcon size={14} />
        </ActionIcon>
      </ComposerTooltip>
      <VisuallyHidden role="status" aria-live="polite">
        {listening
          ? "Listening. Words appear dimmed in the message box. Choose the check to add them or the cross to discard them."
          : "Starting the microphone"}
      </VisuallyHidden>
    </Group>
  );
}
