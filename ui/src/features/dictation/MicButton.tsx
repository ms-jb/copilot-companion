import type { Dictation } from "./useDictation";
import { ComposerIconButton } from "../../components/ComposerIconButton";

/**
 * The microphone beside Send. Pressing it starts listening and the toolbar then shows the
 * recording bar instead; it is slashed and disabled where the browser can't recognize speech.
 */
export function MicButton({ dictation, disabled }: { dictation: Dictation; disabled: boolean }) {
  const { state, unsupported, toggle } = dictation;
  const { phase } = state;
  const active = phase === "starting" || phase === "recording";
  const label = unsupported ? "Dictation isn't available in this browser" : "Dictate";
  return (
    <ComposerIconButton
      label={label}
      tip={unsupported ? label : `${label} (Ctrl+Space)`}
      aria-keyshortcuts="Control+Space"
      data-state={phase}
      disabled={(disabled && !active) || unsupported}
      loading={phase === "starting"}
      loaderProps={{ size: 12 }}
      onClick={toggle}
    >
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <rect
          x="9"
          y="3"
          width="6"
          height="11"
          rx="3"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        />
        <path
          d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        {unsupported && (
          <path d="m4 4 16 16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        )}
      </svg>
    </ComposerIconButton>
  );
}
