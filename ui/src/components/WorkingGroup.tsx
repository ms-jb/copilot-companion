import { Box, Collapse, UnstyledButton } from "@mantine/core";
import { useEffect, useId, useState } from "react";
import { ChevronRightIcon } from "./ChatIcons";
import { ActivityList } from "./ActivityRows";
import { finishedElapsedMs, liveElapsedMs, workingLabel, type TurnSteps } from "./working";
import styles from "./WorkingGroup.module.css";

/** Counts up once a second while `running`; the group's header is the only thing that re-renders. */
function useLiveElapsed(turn: TurnSteps): number | null {
  const { running, startMs, latestMs } = turn;
  const [learned, setLearned] = useState({ latestMs, at: Date.now() });
  if (learned.latestMs !== latestMs) setLearned({ latestMs, at: Date.now() });
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setTick((tick) => tick + 1), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return running ? liveElapsedMs(startMs, latestMs, Date.now() - learned.at) : null;
}

/**
 * Everything the agent did in one turn, folded into one line like the Copilot app: "Working · 1m
 * 42s" while the turn runs (open, so its steps can be followed), then "Worked for 1m 42s" and
 * closed. `open` is the reader's choice when they made one; the reply is never inside the group.
 */
export function WorkingGroup({
  turn,
  open,
  onToggle,
}: {
  turn: TurnSteps;
  open: boolean | undefined;
  onToggle: (open: boolean) => void;
}) {
  const panelId = useId();
  const live = useLiveElapsed(turn);
  const expanded = open ?? turn.running;
  const label = workingLabel(turn.running, turn.running ? live : finishedElapsedMs(turn));
  return (
    <Box className={styles.group} data-running={turn.running || undefined}>
      <UnstyledButton
        className={styles.header}
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => onToggle(!expanded)}
      >
        <span className={styles.chevron} data-open={expanded || undefined}>
          <ChevronRightIcon size={14} />
        </span>
        <span className={styles.label}>{label}</span>
      </UnstyledButton>
      <Collapse expanded={expanded} id={panelId} keepMounted={false}>
        <Box className={styles.rail}>
          <ActivityList items={turn.items} />
        </Box>
      </Collapse>
    </Box>
  );
}
