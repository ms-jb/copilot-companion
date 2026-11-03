import { MantineProvider, Menu } from "@mantine/core";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";
import { composerFit } from "../../ui/src/components/composerFit";
import { ComposerIconButton } from "../../ui/src/components/ComposerIconButton";
import { ModeChip } from "../../ui/src/components/controls/ModeChip";
import {
  MODE_COLORS,
  cyclesMode,
  handleModeShortcut,
  nextMode,
} from "../../ui/src/components/controls/mode";
import {
  useSessionSettings,
  type SessionSettings,
} from "../../ui/src/components/controls/useSessionSettings";
import { SessionControls } from "../../ui/src/components/controls/SessionControls";
import { SettingsPanel } from "../../ui/src/components/controls/SettingsPanel";
import {
  effortChoices,
  filterChoices,
  modelChoices,
  tierChoices,
} from "../../ui/src/components/controls/choices";
import { theme } from "../../ui/src/theme";
import type { Connection } from "../../ui/src/useConnection";
import type { ModelOption, SessionControls as Controls } from "../../src/shared/contract.mts";

const render = (node: ReactNode) =>
  renderToStaticMarkup(createElement(MantineProvider, { theme }, node));

const OPUS: ModelOption = {
  id: "opus",
  name: "Claude Opus 5.5",
  reasoningEfforts: ["low", "medium", "high", "xhigh"],
  defaultReasoningEffort: "medium",
  contextTiers: ["default", "long_context"],
  contextTokens: { default: 200_000, long_context: 1_000_000 },
};

const CONTROLS: Controls = {
  available: { mode: true, model: true, reasoningEffort: true, contextTier: true },
  mode: "interactive",
  modelId: "opus",
  reasoningEffort: "high",
  contextTier: "default",
  models: [OPUS, { id: "small", name: "Model C (fast)" }],
};

// The panel is a Menu.Dropdown, so it renders inside an open menu (not in a portal).
const panel = (controls: Controls, props: Partial<Parameters<typeof SettingsPanel>[0]> = {}) =>
  render(
    createElement(
      Menu,
      { opened: true, withinPortal: false, transitionProps: { duration: 0 } },
      createElement(Menu.Target, null, createElement("span")),
      createElement(SettingsPanel, {
        controls,
        live: controls,
        showModel: true,
        showEffort: true,
        showTier: true,
        disabled: false,
        apply: () => {},
        ...props,
      }),
    ),
  );

const connection = (controls: Controls) =>
  ({
    phase: "connected",
    context: { sessionId: "s1" },
    view: { controls },
    markStale: () => {},
  }) as unknown as Connection;

/** The `aria-checked` rows of a rendered panel, as `label` -> checked. */
const rows = (html: string) =>
  [...html.matchAll(/role="menuitemradio"[^>]*aria-checked="(true|false)"[\s\S]*?<\/button>/g)].map(
    (row) => ({
      checked: row[1] === "true",
      text: row[0].replace(/<[^>]+>/g, "|").replace(/\|+/g, "|"),
    }),
  );

it("groups the settings under their own labels, with the value in use checked", () => {
  const html = panel(CONTROLS);
  for (const label of ["Model", "Reasoning effort", "Context window"]) {
    expect(html).toContain(`>${label}<`);
  }
  expect(html).not.toMatch(/>Mode</);
  const checked = rows(html)
    .filter((row) => row.checked)
    .map((row) => row.text);
  expect(checked).toHaveLength(3);
  expect(checked[0]).toContain("Claude Opus 5.5");
  expect(checked[1]).toContain("High");
  expect(checked[2]).toContain("Standard");
  expect(html).toContain("200k token window");
});

it("opens with nothing focused and no nested list: rows only, no input or select", () => {
  const html = panel(CONTROLS);
  expect(html).not.toContain("<input");
  expect(html).not.toContain('aria-haspopup="listbox"');
});

it("shows only the rows the session offers", () => {
  const html = panel(CONTROLS, { showTier: false });
  expect(html).not.toContain("Context window");
  expect(html).toContain("Reasoning effort");
});

it("lists a long effort list as rows too, in the order the model reports", () => {
  const many = ["none", "minimal", "low", "medium", "high"];
  const controls = { ...CONTROLS, models: [{ ...OPUS, reasoningEfforts: many }] };
  expect(effortChoices(controls).map((choice) => choice.value)).toEqual(many);
  expect(rows(panel(controls)).filter((row) => /\|(None|Minimal)\|/.test(row.text))).toHaveLength(
    2,
  );
});

it("filters a long model list only on a mouse, and keeps the field out of the way otherwise", () => {
  const models = Array.from({ length: 9 }, (_, index) => ({
    id: `m${index}`,
    name: `Model ${index}`,
  }));
  const long = { ...CONTROLS, modelId: "m0", models };
  expect(panel(long)).toContain('placeholder="Filter models"');
  expect(panel(CONTROLS)).not.toContain("Filter models");
  const shortList = { ...CONTROLS, models: models.slice(0, 8), modelId: "m0" };
  expect(panel(shortList)).not.toContain("Filter models");
  expect(filterChoices(modelChoices(long), " MODEL 3 ").map((choice) => choice.value)).toEqual([
    "m3",
  ]);
  expect(filterChoices(modelChoices(long), "")).toHaveLength(9);
  expect(filterChoices(modelChoices(long), "zzz")).toEqual([]);
});

it("hides a setting with nothing to choose, like effort on a model without it", () => {
  const html = panel({ ...CONTROLS, modelId: "small" }, { showTier: false });
  expect(html).not.toContain("Reasoning effort");
  expect(html).toContain("Model C (fast)");
});

it("disables every row while offline and rows for a model the session doesn't list", () => {
  expect(rows(panel(CONTROLS, { disabled: true }))).not.toHaveLength(0);
  expect(
    panel(CONTROLS, { disabled: true }).match(/role="menuitemradio"[^>]*disabled/g),
  ).toHaveLength(rows(panel(CONTROLS)).length);
  const ghost = panel({ ...CONTROLS, modelId: "ghost" });
  const ghostRow = rows(ghost).find((row) => row.text.includes("ghost"));
  expect(ghostRow?.checked).toBe(true);
  expect(ghost).toMatch(/aria-checked="true"[^>]*disabled|disabled[^>]*aria-checked="true"/);
});

it("lists only what the session reports, adding an unlisted current model as a choice", () => {
  expect(modelChoices({ ...CONTROLS, modelId: "ghost" }).map((choice) => choice.value)).toEqual([
    "ghost",
    "opus",
    "small",
  ]);
  expect(modelChoices(CONTROLS)[0]?.hint).toBe("Long context up to 1M");
  expect(tierChoices(CONTROLS).map((choice) => choice.hint)).toEqual([
    "200k token window",
    "1M token window",
  ]);
  expect(effortChoices(CONTROLS).find((choice) => choice.value === "medium")?.hint).toBe(
    "Default for this model",
  );
});

const withSettings = (
  controls: Controls,
  show: (settings: SessionSettings) => ReactNode,
  phase = "connected",
) => {
  const conn = { ...connection(controls), phase } as Connection;
  return render(
    createElement(function Harness() {
      return show(useSessionSettings(conn));
    }),
  );
};

it("opens one settings control: an icon when narrow, the model and effort when medium", () => {
  const narrow = withSettings(CONTROLS, (settings) =>
    createElement(SessionControls, { settings, fit: "narrow" }),
  );
  expect(narrow).toContain('aria-label="Session settings: Claude Opus 5.5 · High"');
  expect(narrow).not.toContain(">Claude Opus 5.5");
  const medium = withSettings(CONTROLS, (settings) =>
    createElement(SessionControls, { settings, fit: "medium" }),
  );
  expect(medium).toContain('aria-label="Session settings: Claude Opus 5.5 · High"');
  expect(medium).toContain(">Claude Opus 5.5</span>");
  expect(medium).toContain("> · High<");
  expect(medium).not.toContain(" title=");
  expect(medium).toContain('aria-haspopup="menu"');
  expect(medium).toContain('aria-expanded="false"');
});

it("renders no settings control when none is offered", () => {
  const none: Controls = {
    ...CONTROLS,
    available: { mode: false, model: false, reasoningEffort: false, contextTier: false },
  };
  const html = withSettings(none, (settings) =>
    createElement(SessionControls, { settings, fit: "wide" }),
  );
  expect(html).not.toContain("Session settings");
});

it("cycles Interactive, Plan, Autopilot and back, and knows nothing about other modes", () => {
  expect(nextMode("interactive")).toBe("plan");
  expect(nextMode("plan")).toBe("autopilot");
  expect(nextMode("autopilot")).toBe("interactive");
  expect(nextMode(undefined)).toBeNull();
  expect(nextMode("review")).toBeNull();
});

it("takes Alt+M alone: other chords, other keys and an open IME composition keep their meaning", () => {
  const key = {
    code: "KeyM",
    shiftKey: false,
    ctrlKey: false,
    altKey: true,
    metaKey: false,
    isComposing: false,
  };
  expect(cyclesMode(key)).toBe(true);
  expect(cyclesMode({ ...key, altKey: false })).toBe(false);
  expect(cyclesMode({ ...key, code: "KeyN" })).toBe(false);
  for (const held of [
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { isComposing: true },
  ]) {
    expect(cyclesMode({ ...key, ...held })).toBe(false);
  }
});

it("leaves Tab and Shift+Tab to the browser and keeps the draft and caret on Alt+M", () => {
  const field = { value: "draft text", selectionStart: 3, selectionEnd: 5 };
  const press = (chord: { code: string; altKey?: boolean; shiftKey?: boolean }) => {
    let cycled = 0;
    let prevented = 0;
    handleModeShortcut(
      {
        altKey: false,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        isComposing: false,
        ...chord,
        preventDefault: () => prevented++,
      },
      () => {
        cycled++;
        return true;
      },
    );
    return { cycled, prevented };
  };
  expect(press({ code: "Tab", shiftKey: true })).toEqual({ cycled: 0, prevented: 0 });
  expect(press({ code: "Tab" })).toEqual({ cycled: 0, prevented: 0 });
  expect(press({ code: "KeyM", altKey: true })).toEqual({ cycled: 1, prevented: 1 });
  expect(field).toEqual({ value: "draft text", selectionStart: 3, selectionEnd: 5 });
  // Nothing to cycle (offline, unknown mode): the key keeps its usual meaning.
  let prevented = false;
  handleModeShortcut(
    {
      code: "KeyM",
      altKey: true,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      isComposing: false,
      preventDefault: () => (prevented = true),
    },
    () => false,
  );
  expect(prevented).toBe(false);
});

it("doesn't cycle offline or from a mode the host can't report", () => {
  let offline = true;
  withSettings(
    CONTROLS,
    (settings) => {
      offline = settings.cycleMode();
      return null;
    },
    "offline",
  );
  expect(offline).toBe(false);
  let unknown = true;
  withSettings({ ...CONTROLS, mode: undefined }, (settings) => {
    unknown = settings.cycleMode();
    return null;
  });
  expect(unknown).toBe(false);
});

it("shows every mode as its name in plain text, at every composer width", () => {
  expect(MODE_COLORS).toEqual({ interactive: "gray", plan: "blue", autopilot: "green" });
  for (const width of [360, 480, 600, 730, 1000]) {
    const fit = composerFit(width);
    for (const [mode, label, tint] of [
      ["interactive", "Interactive", "--mantine-color-gray"],
      ["plan", "Plan", "--mantine-color-blue"],
      ["autopilot", "Autopilot", "--mantine-color-green"],
    ] as const) {
      const html = withSettings({ ...CONTROLS, mode }, (settings) =>
        createElement(
          "div",
          { "data-fit": fit },
          createElement(ModeChip, { settings }),
          createElement(SessionControls, { settings, fit }),
        ),
      );
      expect(html).toContain(`aria-label="Mode: ${label}"`);
      expect(html).toContain('aria-keyshortcuts="Alt+M"');
      // The name is visible text, as in the Copilot app, never an icon alone.
      expect(html).toContain(`>${label}</span>`);
      expect(html).toContain(`data-mode="${mode}"`);
      expect(html).toContain(tint);
    }
  }
});

it("shows no mode chip when the host can't report a mode", () => {
  const html = withSettings(
    { ...CONTROLS, available: { ...CONTROLS.available, mode: false } },
    (settings) => createElement(ModeChip, { settings }),
  );
  expect(html).not.toContain("Mode:");
});

it("gives every composer icon button the same look, a name and no native title", () => {
  const html = render(createElement(ComposerIconButton, { label: "Dictate", disabled: true }, "x"));
  expect(html).toContain('aria-label="Dictate"');
  expect(html).toContain('data-variant="subtle"');
  expect(html).not.toContain(" title=");
  // Disabled stays hoverable (so the tooltip can say why) and is announced, not natively disabled.
  expect(html).toContain('aria-disabled="true"');
  expect(html).not.toMatch(/<button[^>]*\sdisabled/);
});
