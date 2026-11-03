import {
  Badge,
  Box,
  Code,
  Collapse,
  Stack,
  Text,
  UnstyledButton,
  VisuallyHidden,
} from "@mantine/core";
import { useId, useState, type ReactNode } from "react";
import { MarkdownView } from "../MarkdownView";
import type { ActivityItem, ReasoningItem, ToolItem } from "../shared";
import { firstLine, formatDuration, TOOL_STATE_LABEL } from "./activity";
import { StepIcon, ThoughtIcon } from "./StepIcon";
import { toolKind, toolText } from "./working";
import styles from "./ActivityRows.module.css";

/** One step on one line; a step with more to show opens a panel under it when pressed. */
function StepRow({
  icon,
  opened,
  onToggle,
  children,
  panel,
}: {
  icon: ReactNode;
  opened: boolean;
  onToggle: () => void;
  children: ReactNode;
  panel?: ReactNode;
}) {
  const panelId = useId();
  if (!panel) {
    return (
      <Box className={styles.row} data-static>
        {icon}
        {children}
      </Box>
    );
  }
  return (
    <>
      <UnstyledButton
        className={styles.row}
        aria-expanded={opened}
        aria-controls={panelId}
        onClick={onToggle}
      >
        {icon}
        {children}
      </UnstyledButton>
      <Collapse expanded={opened} id={panelId} keepMounted={false}>
        <Box className={styles.panel}>{panel}</Box>
      </Collapse>
    </>
  );
}

/** Thinking: a "Thinking" row while it streams, then "Thought"; pressing it shows the text. */
function Thought({ item }: { item: ReasoningItem }) {
  const streaming = item.streaming === true;
  const [opened, setOpened] = useState(false);
  return (
    <Box className={styles.item} role="listitem" data-kind="reasoning">
      <StepRow
        icon={<ThoughtIcon streaming={streaming} />}
        opened={opened}
        onToggle={() => setOpened((value) => !value)}
        panel={
          <Box className={styles.thoughtText}>
            <MarkdownView text={item.text} streaming={streaming} />
            {item.truncated && (
              <Text size="xs" c="dimmed" fs="italic">
                Thinking shortened.
              </Text>
            )}
          </Box>
        }
      >
        <Text span className={styles.text} data-muted={!streaming || undefined}>
          {streaming ? "Thinking" : "Thought"}
        </Text>
        {!opened && !streaming && (
          <Text span truncate="end" className={styles.detail}>
            {firstLine(item.text)}
          </Text>
        )}
      </StepRow>
    </Box>
  );
}

function ToolRow({ item }: { item: ToolItem }) {
  const [opened, setOpened] = useState(false);
  const duration = item.durationMs === undefined ? undefined : formatDuration(item.durationMs);
  const panel =
    item.args || item.result ? (
      <Stack gap={6}>
        {item.title && item.title !== item.name && (
          <Text size="xs" c="dimmed">
            Tool <Code>{item.name}</Code>
          </Text>
        )}
        {item.args && (
          <div>
            <Text size="xs" c="dimmed" mb={2}>
              Arguments
            </Text>
            <Code block className={styles.code}>
              {item.args}
            </Code>
          </div>
        )}
        {item.result && (
          <div>
            <Text size="xs" c={item.state === "failed" ? "red" : "dimmed"} mb={2}>
              {item.state === "failed" ? "Error" : "Result"}
            </Text>
            <Code block className={styles.code}>
              {item.result}
            </Code>
          </div>
        )}
      </Stack>
    ) : undefined;
  return (
    <Box className={styles.item} role="listitem" data-kind="tool" data-state={item.state}>
      <StepRow
        icon={<StepIcon kind={toolKind(item.name)} state={item.state} detail={item.detail} />}
        opened={opened}
        onToggle={() => setOpened((value) => !value)}
        panel={panel}
      >
        <VisuallyHidden>{TOOL_STATE_LABEL[item.state]}</VisuallyHidden>
        <Text span truncate="end" className={styles.text}>
          {toolText(item)}
        </Text>
        {item.state === "failed" && (
          <Badge size="xs" color="red" variant="light" className={styles.badge}>
            Failed
          </Badge>
        )}
        {duration && item.state !== "running" && (
          <Text span size="xs" c="dimmed" className={styles.meta}>
            {duration}
          </Text>
        )}
      </StepRow>
    </Box>
  );
}

/** A turn's thinking and tool calls, one line each. */
export function ActivityList({ items }: { items: readonly ActivityItem[] }) {
  return (
    <Box className={styles.list} role="list" aria-label="Steps">
      {items.map((item) =>
        item.kind === "reasoning" ? (
          <Thought key={item.id} item={item} />
        ) : (
          <ToolRow key={item.id} item={item} />
        ),
      )}
    </Box>
  );
}
