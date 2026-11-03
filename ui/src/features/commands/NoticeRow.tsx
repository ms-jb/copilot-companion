import { Box, Group, Paper, Text } from "@mantine/core";
import { Timestamp } from "../../components/Timestamp";
import styles from "./Commands.module.css";

/**
 * What a slash command answered. Always plain text: command output can hold paths or markup-like
 * text, so it is never parsed as Markdown or HTML.
 */
export function NoticeRow({
  title,
  text,
  timestamp,
}: {
  title?: string;
  text: string;
  timestamp: string;
}) {
  return (
    <Paper
      role="note"
      aria-label={title ?? "Notice"}
      withBorder
      radius="md"
      px="sm"
      py="xs"
      className={styles.notice}
    >
      <Group gap="xs" wrap="nowrap" justify="space-between" mb={text ? 4 : 0}>
        <Text span size="xs" fw={600} c="dimmed" ff="monospace" truncate>
          {title ?? "Notice"}
        </Text>
        <Timestamp value={timestamp} />
      </Group>
      {text && (
        <Box className={styles.noticeText} fz="sm">
          {text}
        </Box>
      )}
    </Paper>
  );
}
