import { Button, CheckIcon, Menu, Stack, Text, VisuallyHidden } from "@mantine/core";
import { useEffect, useState } from "react";
import { fetchUsage } from "../../api";
import type { ApprovalMode } from "../../shared";
import { ComposerTooltip } from "../../components/ComposerIconButton";
import { useTouchSize } from "../../components/touchSize";
import type { Connection } from "../../useConnection";
import { APPROVAL_LABELS } from "./model";
import type { CommandsController } from "./useCommands";

const APPROVAL_COLORS: Record<ApprovalMode, string> = {
  manual: "gray",
  assisted: "yellow",
  "allow-all": "orange",
};

/** The approval modes as menu items, in the "+" menu and under the chip. The user picks; nothing else does. */
export function ApprovalItems({ commands }: { commands: CommandsController }) {
  const size = useTouchSize();
  const { approvals } = commands;
  if (!approvals) return null;
  return (
    <>
      {approvals.modes.map((mode) => (
        <Menu.Item
          key={mode}
          mih={size}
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

/**
 * Shows the approval mode while it is looser than asking every time, so it is never forgotten, and
 * lists the modes to change it. Hidden in the default mode and when the session can't report one.
 */
export function ApprovalsChip({ commands }: { commands: CommandsController }) {
  const size = useTouchSize();
  const [opened, setOpened] = useState(false);
  const { approvals } = commands;
  if (!approvals || approvals.mode === "manual") return null;
  const { label } = APPROVAL_LABELS[approvals.mode];
  return (
    <Menu
      opened={opened}
      onChange={setOpened}
      position="top-start"
      offset={8}
      width={280}
      shadow="md"
      disabled={commands.working}
    >
      <Menu.Target>
        <ComposerTooltip label="Change approvals" hidden={opened}>
          <Button
            variant="light"
            color={APPROVAL_COLORS[approvals.mode]}
            radius="md"
            size="compact-sm"
            h={size}
            px="xs"
            fw={400}
            flex="none"
            aria-label={`Approvals: ${label}`}
            aria-haspopup="menu"
          >
            {label}
          </Button>
        </ComposerTooltip>
      </Menu.Target>
      <Menu.Dropdown>
        <ApprovalItems commands={commands} />
      </Menu.Dropdown>
    </Menu>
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
  const size = useTouchSize();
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
        h={size}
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
