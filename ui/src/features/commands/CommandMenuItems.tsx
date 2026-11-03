import { Menu } from "@mantine/core";
import { useTouchSize } from "../../components/touchSize";
import { ApprovalItems } from "./ApprovalsChip";
import type { CommandsController } from "./useCommands";

/** The "+" menu's session actions, each shown only when this Copilot lists the command behind it. */
export function CommandMenuItems({
  commands,
  disabled,
}: {
  commands: CommandsController;
  disabled: boolean;
}) {
  const size = useTouchSize();
  const item = (name: string, label: string, onClick: () => void) =>
    commands.has(name) ? (
      <Menu.Item mih={size} disabled={disabled || commands.working} onClick={onClick}>
        {label}
      </Menu.Item>
    ) : null;
  const hasActions = ["compact", "rewind", "clear", "agent", "rename", "usage"].some(commands.has);
  if (!hasActions && !commands.approvals) return null;
  return (
    <>
      {commands.approvals && (
        <>
          <Menu.Divider />
          <Menu.Label>Approvals</Menu.Label>
          <ApprovalItems commands={commands} />
        </>
      )}
      {hasActions && (
        <>
          <Menu.Divider />
          <Menu.Label>Session</Menu.Label>
          {item("compact", "Compact conversation", () => void commands.runNamed("/compact"))}
          {item("rewind", "Rewind…", () => commands.openDialog({ type: "rewind" }))}
          {item("clear", "Clear conversation…", () => commands.openDialog({ type: "clear" }))}
          {item("agent", "Choose agent…", () => commands.openDialog({ type: "agent" }))}
          {item("rename", "Rename session…", () => commands.openDialog({ type: "rename" }))}
          {item("usage", "Show usage", () => void commands.runNamed("/usage"))}
        </>
      )}
    </>
  );
}
