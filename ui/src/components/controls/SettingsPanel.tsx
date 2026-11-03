import { Fragment, useState, type ReactNode } from "react";
import { Menu, ScrollArea, Stack, Text } from "@mantine/core";
import type { ContextTier, ControlChange, SessionControls as Controls } from "../../shared";
import { useTouchSize } from "../touchSize";
import { effectiveEffort } from "./labels";
import { effortChoices, filterChoices, modelChoices, tierChoices, type Choice } from "./choices";

/** Above this many models the list gets a filter field (long model lists). */
const SEARCH_THRESHOLD = 8;

/** One setting: its name, then a radio row per choice with a line about it. */
function ChoiceGroup({
  label,
  choices,
  value,
  disabled,
  isUnavailable,
  empty,
  onChange,
}: {
  label: string;
  choices: Choice[];
  value: string | undefined;
  disabled: boolean;
  isUnavailable?: (choice: Choice) => boolean;
  empty?: string;
  onChange: (value: string) => void;
}): ReactNode {
  return (
    <>
      <Menu.Label>{label}</Menu.Label>
      <Menu.RadioGroup value={value ?? null} onChange={onChange}>
        {choices.map((choice) => (
          <Menu.RadioItem
            key={choice.value}
            value={choice.value}
            disabled={disabled || isUnavailable?.(choice)}
          >
            <Stack gap={0} miw={0}>
              <Text size="sm" fw={choice.value === value ? 600 : 400} truncate>
                {choice.label}
              </Text>
              {choice.hint && (
                <Text size="xs" c="dimmed">
                  {choice.hint}
                </Text>
              )}
            </Stack>
          </Menu.RadioItem>
        ))}
      </Menu.RadioGroup>
      {choices.length === 0 && empty && (
        <Text size="sm" c="dimmed" px="sm" py="xs">
          {empty}
        </Text>
      )}
    </>
  );
}

/**
 * The session settings as the contents of a `Menu.Dropdown`, the same menu the mode chip uses:
 * Model, Reasoning effort and Context window, each only when the host verified it (the mode has
 * its own chip). A row applies as soon as it is picked and the menu stays open so related settings
 * can be changed together. Options come only from the session. Nothing takes focus when the menu
 * opens; a filter field appears only above a long model list, and never on touch.
 */
export function SettingsPanel({
  controls,
  live,
  showModel,
  showEffort,
  showTier,
  disabled,
  apply,
}: {
  /** What to show: the live values with any requested change laid over them. */
  controls: Controls;
  live: Controls;
  showModel: boolean;
  showEffort: boolean;
  showTier: boolean;
  disabled: boolean;
  apply: (change: ControlChange) => void;
}): ReactNode {
  const touch = useTouchSize() === 44;
  const [query, setQuery] = useState("");
  const models = modelChoices(live);
  // A search field raises the on-screen keyboard; touch scrolls the list instead.
  const searchable = showModel && !touch && models.length > SEARCH_THRESHOLD;
  const effort = effectiveEffort(controls);
  const sections: { key: string; node: ReactNode }[] = [];
  if (showModel) {
    sections.push({
      key: "model",
      node: (
        <ChoiceGroup
          label="Model"
          choices={filterChoices(models, searchable ? query : "")}
          value={controls.modelId}
          disabled={disabled}
          isUnavailable={({ value }) => !live.models.some((model) => model.id === value)}
          empty="No matches"
          onChange={(value) => value !== controls.modelId && apply({ modelId: value })}
        />
      ),
    });
  }
  const efforts = effortChoices(live);
  if (showEffort && efforts.length > 0) {
    sections.push({
      key: "effort",
      node: (
        <ChoiceGroup
          label="Reasoning effort"
          choices={efforts}
          value={effort}
          disabled={disabled}
          onChange={(value) => value !== effort && apply({ reasoningEffort: value })}
        />
      ),
    });
  }
  if (showTier) {
    sections.push({
      key: "tier",
      node: (
        <ChoiceGroup
          label="Context window"
          choices={tierChoices(live)}
          value={controls.contextTier ?? "default"}
          disabled={disabled}
          onChange={(value) => apply({ contextTier: value as ContextTier })}
        />
      ),
    });
  }
  return (
    <Menu.Dropdown maw="calc(100vw - 16px)" aria-label="Session settings">
      {searchable && (
        <Menu.Search
          placeholder="Filter models"
          aria-label="Filter models"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      )}
      <ScrollArea.Autosize mah="min(60dvh, 26rem)" type="auto" offsetScrollbars="y">
        {sections.map(({ key, node }, index) => (
          <Fragment key={key}>
            {index > 0 && <Menu.Divider />}
            {node}
          </Fragment>
        ))}
      </ScrollArea.Autosize>
    </Menu.Dropdown>
  );
}
