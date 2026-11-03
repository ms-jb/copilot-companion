/**
 * How much of the toolbar the composer shows inline, decided by the composer's own width (the chat
 * rail is resizable and the chat is also a full-width screen on a phone), never the viewport.
 * The "+" menu, the mode and the right-hand buttons show at every width:
 * - `wide`: the model, the effort and the context window as text.
 * - `medium`: the model and the effort as text.
 * - `narrow`: the settings are an icon, so the mode and the buttons beside it still fit.
 */
export type ComposerFit = "wide" | "medium" | "narrow";

/** At least this wide (the text box, not the composer around it) fits every picker in a row. */
export const WIDE_MIN = 740;
/** Under this the model name no longer fits beside three icon buttons and the context ring. */
export const MEDIUM_MIN = 520;

/** A width of 0 is a composer not measured yet (first paint, or no layout): show everything. */
export function composerFit(width: number): ComposerFit {
  if (width === 0 || width >= WIDE_MIN) return "wide";
  return width >= MEDIUM_MIN ? "medium" : "narrow";
}

/**
 * Under this the percentage beside the context ring would squeeze the mode chip and the settings
 * button out of the row, so only the ring shows (its tooltip and panel still give the number).
 */
export const CONTEXT_LABEL_MIN = 352;

export function contextLabelFits(width: number): boolean {
  return width === 0 || width >= CONTEXT_LABEL_MIN;
}
