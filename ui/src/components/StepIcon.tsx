import { Loader } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import type { ReactNode } from "react";
import type { ToolState } from "../shared";
import { Icon } from "./ChatIcons";
import { fileBadge, type StepKind } from "./working";
import styles from "./StepIcon.module.css";

const GLYPHS: Record<StepKind, ReactNode> = {
  shell: <path d="m5 8 4 4-4 4M12 17h7" />,
  file: (
    <>
      <path d="M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M14 3v4h4M9 12h6M9 16h6" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="m20 20-4.2-4.2" />
    </>
  ),
  web: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9S14.5 18.4 12 21c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z" />
    </>
  ),
  agent: (
    <>
      <rect x="5" y="8" width="14" height="11" rx="3" />
      <path d="M12 4v4M9.5 13h.01M14.5 13h.01" />
    </>
  ),
  tool: <path d="M14.5 6.5a4 4 0 0 0-5 5L4 17l3 3 5.5-5.5a4 4 0 0 0 5-5l-2.5 2.5-2.5-.5-.5-2.5z" />,
};

const CrossGlyph = <path d="M7 7l10 10M17 7 7 17" />;

/** The one-line step's icon: a kind glyph (a language badge for source files), a spinner while it runs. */
export function StepIcon({
  kind,
  state,
  detail,
}: {
  kind: StepKind;
  state: ToolState;
  detail?: string;
}) {
  const reduceMotion = useReducedMotion();
  const badge = kind === "file" ? fileBadge(detail) : null;
  return (
    <span className={styles.icon} data-state={state} aria-hidden="true">
      {state === "running" && !reduceMotion ? (
        <Loader size={12} color="currentColor" />
      ) : state === "failed" ? (
        <Icon size={15}>{CrossGlyph}</Icon>
      ) : badge ? (
        <span className={styles.badge} data-lang={badge}>
          {badge}
        </span>
      ) : (
        <Icon size={15}>{GLYPHS[kind]}</Icon>
      )}
    </span>
  );
}

/** The thinking row's icon: a dashed circle that turns while the model is still thinking. */
export function ThoughtIcon({ streaming }: { streaming: boolean }) {
  return (
    <span className={styles.icon} aria-hidden="true">
      <svg
        className={styles.thought}
        data-streaming={streaming || undefined}
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray="3.2 3.6"
      >
        <circle cx="12" cy="12" r="8.5" />
      </svg>
    </span>
  );
}
