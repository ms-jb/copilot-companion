import { Badge, Button, Skeleton, Text, Tooltip } from "@mantine/core";
import type { MouseEvent } from "react";
import { requestOpenSession } from "../../api";
import type { Connection } from "../../useConnection";
import { nativeSessionPanel, relativeSessionTime, sessionLink, stateLabels } from "./model";
import { useSessions } from "./useSessions";
import classes from "./SessionsSection.module.css";

export function SessionsSection({ connection }: { connection: Connection }) {
  const { data, stale, retry } = useSessions(connection);
  const nativePanel = nativeSessionPanel(location.hostname, import.meta.env.DEV);
  const now = Date.now();
  return (
    <section className={classes.section} aria-label="Sessions">
      <Text component="h2" className={classes.heading}>
        Sessions
      </Text>
      {stale && (
        <div className={classes.notice} role="status">
          <Text size="xs">{data ? "Last known sessions. Not live." : "Sessions unavailable."}</Text>
          {connection.phase === "connected" && (
            <Button variant="subtle" size="compact-xs" onClick={retry}>
              Retry
            </Button>
          )}
        </div>
      )}
      {!data && !stale && <Skeleton height={48} radius="sm" aria-label="Loading sessions" />}
      {data?.source === "local" && (
        <Text size="xs" c="dimmed">
          Recent local sessions. Other activity and app links are unavailable.
        </Text>
      )}
      {data && data.source !== "unavailable" && data.sessions.length === 0 && (
        <Text size="xs" c="dimmed">
          No sessions to show.
        </Text>
      )}
      <ul className={classes.list}>
        {data?.sessions.map((row) => {
          const href = !stale ? sessionLink(row, nativePanel) : undefined;
          const open = (event: MouseEvent<HTMLAnchorElement>) => {
            const { context } = connection;
            if (!href || !context || event.button !== 0) return;
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            // Switch through the app directly; the link (through the OS) is the fallback.
            event.preventDefault();
            void requestOpenSession(context, row.id).then((opened) => {
              if (!opened) window.open(href, "_blank", "noopener,noreferrer");
            });
          };
          const label = stale ? "Activity unknown" : stateLabels[row.state];
          const content = (
            <>
              <span
                className={classes.dot}
                data-state={stale ? "unknown" : row.state}
                aria-hidden="true"
              />
              <span className={classes.details}>
                <span className={classes.title}>{row.title}</span>
                {row.project && <span className={classes.project}>{row.project}</span>}
                <span className={classes.meta}>
                  {label} ·{" "}
                  <time dateTime={row.updatedAt ?? undefined}>
                    {relativeSessionTime(row.updatedAt, now)}
                  </time>
                </span>
                {row.current && (
                  <Badge size="xs" variant="light">
                    Current
                  </Badge>
                )}
              </span>
            </>
          );
          return (
            <li key={row.id}>
              <Tooltip
                label={
                  href
                    ? "Open in Copilot. This canvas stays in its current session."
                    : "Read-only here. Open this session from the Copilot app."
                }
                multiline
                w={220}
                events={{ hover: true, focus: true, touch: true }}
              >
                {href ? (
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={classes.row}
                    onClick={open}
                  >
                    {content}
                  </a>
                ) : (
                  <div className={classes.row}>{content}</div>
                )}
              </Tooltip>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
