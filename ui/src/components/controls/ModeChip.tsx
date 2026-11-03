import { Button, CheckIcon, Loader, Menu, Stack, Text, VisuallyHidden } from "@mantine/core";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { SESSION_MODES, type SessionMode } from "../../shared";
import { ApprovalItems } from "../../features/commands/ApprovalsChip";
import { APPROVAL_LABELS } from "../../features/commands/model";
import type { CommandsController } from "../../features/commands/useCommands";
import { ComposerTooltip } from "../ComposerIconButton";
import { CONTROL_SIZE } from "../controlSize";
import { MODE_LABELS } from "./labels";
import { MODE_COLORS } from "./mode";
import type { SessionSettings } from "./useSessionSettings";

const Glyph = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
    <g
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </g>
  </svg>
);

// A shape per mode, so the mode never depends on its color.
const MODE_ICONS: Record<SessionMode, ReactNode> = {
  interactive: (
    <Glyph>
      <path d="M5 6h14v9H10l-4 4v-4H5z" />
    </Glyph>
  ),
  plan: (
    <Glyph>
      <path d="m4 7 1.5 1.5L8 6M4 17l1.5 1.5L8 16M11 7h9M11 17h9M11 12h9" />
    </Glyph>
  ),
  autopilot: (
    <Glyph>
      <path d="M13 3 5 14h6l-1 7 8-11h-6z" />
    </Glyph>
  ),
};

/**
 * The session mode, in the composer at every width, as its name in plain text like the Copilot app
 * (Plan and Autopilot are tinted blue and green; the name says which, so color is never alone).
 * Pressing it lists the three modes (Alt+M in the composer moves to the next one). Renders
 * nothing when the host can't report a mode.
 */
export function ModeChip({
  settings,
  commands,
}: {
  settings: SessionSettings;
  commands?: CommandsController;
}) {
  const { mode, requested, disabled, apply } = settings;
  const [opened, setOpened] = useState(false);
  const spoken = useRef(mode);
  const [announcement, setAnnouncement] = useState("");
  // A change from the keyboard shortcut has no focus change to hear, so say the new mode once.
  useEffect(() => {
    if (mode === spoken.current) return;
    spoken.current = mode;
    if (mode) setAnnouncement(`Mode: ${MODE_LABELS[mode].label}`);
  }, [mode]);
  if (!mode) return null;

  const { label } = MODE_LABELS[mode];
  const approvals = commands?.approvals;
  // A looser approval mode stays visible next to the mode so it is never forgotten.
  const approvalNote =
    approvals && approvals.mode !== "manual" ? APPROVAL_LABELS[approvals.mode].label : null;
  const color = MODE_COLORS[mode];
  return (
    <>
      <Menu
        opened={opened}
        onChange={setOpened}
        position="top-start"
        offset={8}
        width={260}
        shadow="md"
        disabled={disabled}
      >
        <Menu.Target>
          <ComposerTooltip label="Switch mode (Alt+M)" hidden={opened}>
            <Button
              variant={mode === "interactive" ? "subtle" : "light"}
              color={color}
              radius="sm"
              size="compact-xs"
              h={CONTROL_SIZE}
              px={6}
              fw={400}
              flex="none"
              data-mode={mode}
              leftSection={
                requested && "mode" in requested ? (
                  <Loader size={12} color="currentColor" />
                ) : undefined
              }
              aria-label={`Mode: ${label}${approvalNote ? `, approvals: ${approvalNote}` : ""}`}
              aria-haspopup="menu"
              aria-keyshortcuts="Alt+M"
              disabled={disabled}
            >
              {label}
              {approvalNote && ` · ${approvalNote}`}
            </Button>
          </ComposerTooltip>
        </Menu.Target>
        <Menu.Dropdown>
          {SESSION_MODES.map((option) => (
            <Menu.Item
              key={option}
              color={MODE_COLORS[option] === "gray" ? undefined : MODE_COLORS[option]}
              leftSection={MODE_ICONS[option]}
              rightSection={option === mode ? <CheckIcon size={12} /> : null}
              mih={CONTROL_SIZE + 4}
              onClick={() => option !== mode && apply({ mode: option })}
            >
              <Stack gap={0}>
                <Text size="sm" fw={option === mode ? 600 : 400}>
                  {MODE_LABELS[option].label}
                  {option === mode && <VisuallyHidden> (current)</VisuallyHidden>}
                </Text>
                <Text size="xs" c="dimmed">
                  {MODE_LABELS[option].hint}
                </Text>
              </Stack>
            </Menu.Item>
          ))}
          {commands && approvals && (
            <>
              <Menu.Divider />
              <Menu.Label>Approvals</Menu.Label>
              <ApprovalItems commands={commands} />
            </>
          )}
        </Menu.Dropdown>
      </Menu>
      <VisuallyHidden role="status" aria-live="polite">
        {announcement}
      </VisuallyHidden>
    </>
  );
}
