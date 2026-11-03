import { formatTokens } from "../../features/context/usage";
import type { SessionControls as Controls } from "../../shared";
import { TIER_LABELS, activeModel, effortLabel } from "./labels";

export interface Choice {
  value: string;
  label: string;
  hint?: string;
}

/** The session's models in the order it reports them, as rows the settings menu can list. */
export function modelChoices(controls: Controls): Choice[] {
  const choices: Choice[] = controls.models.map((model) => {
    const long = model.contextTokens?.long_context;
    return {
      value: model.id,
      label: model.name,
      hint: model.contextTiers?.includes("long_context")
        ? `Long context${long ? ` up to ${formatTokens(long)}` : ""}`
        : undefined,
    };
  });
  // The session may report a current model it does not list; show it, but it can't be re-picked.
  if (controls.modelId && !controls.models.some((model) => model.id === controls.modelId)) {
    choices.unshift({ value: controls.modelId, label: controls.modelId });
  }
  return choices;
}

export function effortChoices(controls: Controls): Choice[] {
  const model = activeModel(controls);
  return (model?.reasoningEfforts ?? []).map((effort) => ({
    value: effort,
    label: effortLabel(effort),
    hint: effort === model?.defaultReasoningEffort ? "Default for this model" : undefined,
  }));
}

export function tierChoices(controls: Controls): Choice[] {
  const model = activeModel(controls);
  return (model?.contextTiers ?? []).map((tier) => {
    const tokens = model?.contextTokens?.[tier];
    return {
      value: tier,
      label: TIER_LABELS[tier],
      hint: tokens ? `${formatTokens(tokens)} token window` : undefined,
    };
  });
}

/** The choices whose name or id contains `query` (ignoring case and surrounding spaces). */
export function filterChoices(choices: Choice[], query: string): Choice[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return choices;
  return choices.filter(
    ({ value, label }) =>
      label.toLowerCase().includes(needle) || value.toLowerCase().includes(needle),
  );
}
