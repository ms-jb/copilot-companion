import { Button, CheckIcon, Menu, Stack, Text, VisuallyHidden } from "@mantine/core";
import { useEffect, useState } from "react";
import { fetchUsage } from "../../api";
import { ComposerTooltip } from "../../components/ComposerIconButton";
import { CONTROL_SIZE } from "../../components/controlSize";
import type { Connection } from "../../useConnection";
import { APPROVAL_LABELS } from "./model";
import type { CommandsController } from "./useCommands";

/** The approval modes as menu items, in the "+" menu and under the chip. The user picks; nothing else does. */
export function ApprovalItems({ commands }: { commands: CommandsController }) {
  const { approvals } = commands;
  if (!approvals) return null;
  return (
    <>
      {approvals.modes.map((mode) => (
        <Menu.Item
          key={mode}
          closeMenuOnClick
          disabled={commands.working}
          rightSection={mode === approvals.mode ? <CheckIcon size={12} /> : null}
          onClick={() => mode !== approvals.mode && void commands.setApprovals(mode)}
        >
          <Stack gap={0}>
            <Text size="sm" fw={mode === approvals.mode ? 600 : 400}>
              {APPROVAL_LABELS[mode].label}
              {mode === approvals.mode && <VisuallyHidden> (current)</VisuallyHidden>}
            </Text>
            <Text size="xs" c="dimmed">
              {APPROVAL_LABELS[mode].hint}
            </Text>
          </Stack>
        </Menu.Item>
      ))}
    </>
  );
}

const USAGE_RECHECK_MS = 5 * 60_000;

/** The share of the premium allowance left, from the session's own quota; click for /usage. */
export function UsageChip({
  connection,
  commands,
}: {
  connection: Connection;
  commands: CommandsController;
}) {
  const [percent, setPercent] = useState<number | null>(null);
  const connected = connection.phase === "connected" && connection.context !== null;
  const idle = connection.view.status.phase === "idle";
  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    const read = () =>
      void fetchUsage(controller.signal).then(
        (usage) => !controller.signal.aborted && setPercent(usage.remainingPercent),
        () => !controller.signal.aborted && setPercent(null),
      );
    read();
    const timer = setInterval(read, USAGE_RECHECK_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [connected, idle]);
  if (percent === null || !commands.has("usage")) return null;
  return (
    <ComposerTooltip label="Premium allowance left. Press for usage.">
      <Button
        variant="subtle"
        color="gray"
        radius="md"
        size="compact-sm"
        h={CONTROL_SIZE}
        px="xs"
        fw={400}
        flex="none"
        c="dimmed"
        aria-label={`${percent}% of your premium allowance left. Show usage.`}
        onClick={() => void commands.runNamed("/usage")}
      >
        {percent}% left
      </Button>
    </ComposerTooltip>
  );
}
