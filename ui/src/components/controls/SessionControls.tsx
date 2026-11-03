import { Button, CheckIcon, Loader, Menu } from "@mantine/core";
import { useState, type JSX } from "react";
import type { ComposerFit } from "../composerFit";
import { ComposerIconButton, ComposerTooltip } from "../ComposerIconButton";
import { useTouchSize } from "../touchSize";
import { activeModel, settingsParts, settingsSummary } from "./labels";
import { SettingsPanel } from "./SettingsPanel";
import type { SessionSettings } from "./useSessionSettings";
import styles from "./SessionControls.module.css";

const SlidersIcon = ({ size }: { size: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path
      d="M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-7 0v6"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
    />
  </svg>
);

/**
 * The composer's native session settings: one control that shows the model and effort in use and
 * opens a menu, like the mode chip's, grouping model, reasoning effort and context window (an icon
 * on a narrow composer). Only controls the host verified are offered, and options come only from
 * the session. A change the session applies after the current turn keeps a spinner on the control
 * until it lands; a failed change is announced by the composer. The mode has its own chip
 * (`ModeChip`).
 */
export function SessionControls({
  settings,
  fit,
}: {
  settings: SessionSettings;
  fit: ComposerFit;
}): JSX.Element | null {
  const size = useTouchSize();
  const [opened, setOpened] = useState(false);
  const { live, controls, requested, disabled, apply } = settings;
  const { available } = live;
  const showTier = available.contextTier && (activeModel(live)?.contextTiers?.length ?? 0) > 1;
  const showModel = available.model;
  const showEffort = available.reasoningEffort;

  if (!showModel && !showEffort && !showTier) return null;

  const shown = { model: showModel, effort: showEffort, tier: showTier };
  const summary = settingsSummary(controls, shown, fit === "wide");
  const { model, rest } = settingsParts(controls, shown, fit === "wide");
  const trigger =
    fit === "narrow" ? (
      <ComposerIconButton
        label={`Session settings: ${summary}`}
        tip="Session settings"
        active={opened}
        hideTip={opened}
      >
        <SlidersIcon size={20} />
      </ComposerIconButton>
    ) : (
      <ComposerTooltip label={`Session settings: ${summary}`} hidden={opened}>
        <Button
          variant={opened ? "light" : "subtle"}
          color="gray"
          radius="md"
          size="compact-sm"
          h={size}
          px="xs"
          fw={400}
          maw="100%"
          miw={0}
          classNames={{ root: styles.chip, inner: styles.inner, label: styles.label }}
          leftSection={
            requested && !("mode" in requested) ? (
              <Loader size={14} color="currentColor" />
            ) : undefined
          }
          aria-label={`Session settings: ${summary}`}
        >
          {model ? (
            <>
              <span className={styles.model}>{model}</span>
              <span className={styles.rest}>{rest.map((part) => ` · ${part}`).join("")}</span>
            </>
          ) : (
            <span className={styles.rest}>{rest.join(" · ")}</span>
          )}
        </Button>
      </ComposerTooltip>
    );
  return (
    <Menu
      opened={opened}
      onChange={setOpened}
      position="top-start"
      offset={8}
      width={300}
      shadow="md"
      closeOnItemClick={false}
      checkIcon={<CheckIcon size={12} />}
    >
      <Menu.Target>{trigger}</Menu.Target>
      <SettingsPanel
        controls={controls}
        live={live}
        showModel={showModel}
        showEffort={showEffort}
        showTier={showTier}
        disabled={disabled}
        apply={apply}
      />
    </Menu>
  );
}
