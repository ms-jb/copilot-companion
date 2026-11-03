import { useCombobox } from "@mantine/core";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import type { MentionItem } from "../../shared";
import { pickerKey } from "../skills/model";
import { insertMention, mentionTokenAt } from "./model";
import type { CommandsController } from "./useCommands";

interface Options {
  /** The draft as the field shows it. */
  text: string;
  onChange: (text: string) => void;
  /** Off while the draft can't be edited or dictation is adding words. */
  enabled: boolean;
  /** An IME is composing a word; the picker waits for the committed text. */
  composing: boolean;
  commands: CommandsController;
  field: RefObject<HTMLTextAreaElement | null>;
}

const DEBOUNCE_MS = 120;

/**
 * The composer's `@` files, `#` issues and `&` sessions picker. Choosing an item only writes its
 * text into the draft; the message is sent by the user as usual.
 */
export function useMentionPicker({ text, onChange, enabled, composing, commands, field }: Options) {
  const [caret, setCaret] = useState({ start: 0, end: 0 });
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [listed, setListed] = useState<{ key: string; items: MentionItem[] } | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const pendingCaret = useRef<number | null>(null);

  const token = enabled ? mentionTokenAt(text, caret.start, caret.end, composing) : null;
  const key = token ? `${token.trigger}${token.query}` : null;
  const items = listed && listed.key === key ? listed.items : [];
  const open = token !== null && items.length > 0 && dismissed !== text;
  const combobox = useCombobox({ opened: open, onDropdownClose: () => setDismissed(text) });

  const { call } = commands;
  useEffect(() => {
    if (!token || key === null) return;
    let live = true;
    const timer = setTimeout(() => {
      void call({ type: "mentions", trigger: token.trigger, query: token.query }, false).then(
        (outcome) => {
          if (!live) return;
          setListed({
            key,
            items:
              outcome?.kind === "ok" && outcome.result.kind === "mentions"
                ? outcome.result.items
                : [],
          });
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, call]);

  useEffect(() => {
    if (open) setActiveId(combobox.selectFirstOption());
  }, [open, items]);

  useLayoutEffect(() => {
    const at = pendingCaret.current;
    pendingCaret.current = null;
    const input = field.current;
    if (at === null || !input) return;
    input.focus();
    input.setSelectionRange(at, at);
    setCaret({ start: at, end: at });
  }, [text]);

  return {
    combobox,
    items,
    open,
    track: (input: HTMLTextAreaElement) =>
      setCaret({ start: input.selectionStart, end: input.selectionEnd }),
    pick: (insert: string) => {
      if (!token) return;
      const next = insertMention(text, token, insert);
      setDismissed(null);
      pendingCaret.current = next.caret;
      onChange(next.text);
    },
    /** True when the open picker used the key; the composer then leaves it alone. */
    onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (!open) return false;
      const { key: pressed, shiftKey, ctrlKey, metaKey, altKey } = event;
      const action = pickerKey({
        key: pressed,
        shiftKey,
        ctrlKey,
        metaKey,
        altKey,
        isComposing: event.nativeEvent.isComposing,
      });
      if (!action) return false;
      event.preventDefault();
      if (action === "close") setDismissed(text);
      else if (action === "pick") {
        if (combobox.getSelectedOptionIndex() === -1) combobox.selectFirstOption();
        combobox.clickSelectedOption();
      } else {
        setActiveId(
          action === "next" ? combobox.selectNextOption() : combobox.selectPreviousOption(),
        );
      }
      return true;
    },
    activeId,
  };
}

export type MentionPickerState = ReturnType<typeof useMentionPicker>;
