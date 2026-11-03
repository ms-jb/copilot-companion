import { Combobox, Text } from "@mantine/core";
import type { ReactElement } from "react";
import type { MentionPickerState } from "./useMentionPicker";
import styles from "./Mentions.module.css";

/** Anchors the `@` `#` `&` list above `children` (the composer card) while a mention is typed. */
export function MentionPicker({
  picker,
  children,
}: {
  picker: MentionPickerState;
  children: ReactElement;
}) {
  return (
    <Combobox
      store={picker.combobox}
      onOptionSubmit={picker.pick}
      position="top-start"
      width="target"
      offset={6}
      transitionProps={{ duration: 0 }}
    >
      <Combobox.DropdownTarget>{children}</Combobox.DropdownTarget>
      <Combobox.Dropdown className={styles.dropdown}>
        <Combobox.Options aria-label="Mentions" className={styles.options}>
          {picker.items.map((item) => (
            <Combobox.Option key={item.insert} value={item.insert} className={styles.option}>
              <Text size="sm" fw={600} truncate>
                {item.label}
              </Text>
              {item.detail && (
                <Text size="xs" c="dimmed" truncate>
                  {item.detail}
                </Text>
              )}
            </Combobox.Option>
          ))}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  );
}
