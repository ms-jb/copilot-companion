import { FileButton, Menu } from "@mantine/core";
import { useRef, useState } from "react";
import { ATTACHMENT_ACCEPT } from "../features/attachments/files";
import type { useAttachments } from "../features/attachments/useAttachments";
import type { SkillPickerState } from "../features/skills/useSkillPicker";
import { CommandMenuItems } from "../features/commands/CommandMenuItems";
import type { CommandsController } from "../features/commands/useCommands";
import { ComposerIconButton } from "./ComposerIconButton";

const PaperclipIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path
      d="m8 13 7-7a3 3 0 0 1 4 4l-9 9a5 5 0 0 1-7-7l9-9"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  </svg>
);

const PlusIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
    <path
      d="M12 5v14M5 12h14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  </svg>
);

const SlashGlyph = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path
      d="M15 4 9 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  </svg>
);

/**
 * The composer's leftmost control, as in the Copilot app: a "+" that opens a menu to attach files
 * or start a skill (the same as typing "/"), at every width.
 */
export function ComposerTools({
  attachments,
  attachmentsDisabled,
  skills,
  skillsDisabled,
  commands,
}: {
  attachments: ReturnType<typeof useAttachments>;
  attachmentsDisabled: boolean;
  skills: SkillPickerState;
  skillsDisabled: boolean;
  commands: CommandsController;
}) {
  const [menuOpened, setMenuOpened] = useState(false);
  const resetPicker = useRef<() => void>(null);
  const attachLabel = attachments.reading ? "Reading attachments" : "Attach files";

  return (
    // One FileButton: its input must outlive the menu that opens it.
    <FileButton
      multiple
      accept={ATTACHMENT_ACCEPT}
      disabled={attachmentsDisabled}
      resetRef={resetPicker}
      onChange={(files) => {
        resetPicker.current?.();
        if (!attachmentsDisabled) void attachments.add(files);
      }}
    >
      {(props) => (
        <Menu
          position="top-start"
          offset={8}
          returnFocus={false}
          withinPortal={false}
          opened={menuOpened}
          onChange={setMenuOpened}
        >
          <Menu.Target>
            <ComposerIconButton
              label="Add to message"
              tip="Attach files or use a skill"
              active={menuOpened}
              hideTip={menuOpened}
              loading={attachments.reading}
              loaderProps={{ size: 12 }}
            >
              <PlusIcon />
            </ComposerIconButton>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item
              leftSection={<PaperclipIcon />}
              disabled={attachmentsDisabled}
              onClick={props.onClick}
            >
              {attachLabel}
            </Menu.Item>
            {skills.available && (
              <Menu.Item
                leftSection={<SlashGlyph />}
                disabled={skillsDisabled}
                onClick={skills.start}
              >
                Use a skill
              </Menu.Item>
            )}
            <CommandMenuItems commands={commands} disabled={skillsDisabled} />
          </Menu.Dropdown>
        </Menu>
      )}
    </FileButton>
  );
}
