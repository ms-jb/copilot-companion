import { Component, Suspense } from "react";
import type { ReactNode } from "react";
import { Alert, Button, Stack } from "@mantine/core";
import { LoadingSkeleton } from "./LoadingSkeleton";

class PaneErrorBoundary extends Component<
  { title: string; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  // The error message is not shown: a failed chunk or render error can carry page internals.
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Stack p="md">
        <Alert color="red" title={`${this.props.title} did not load`}>
          Reloading the page usually fixes it, for example after an update replaced the files.
        </Alert>
        <Button variant="light" onClick={() => window.location.reload()}>
          Reload
        </Button>
      </Stack>
    );
  }
}

/**
 * One view's own loading and failure state. Each pane has its own, so a slow or broken lazy view
 * never hides the others (Chat keeps its draft behind a failed view).
 */
export function PaneBoundary({
  title,
  children,
  fallback = <LoadingSkeleton />,
}: {
  title: string;
  children: ReactNode;
  /** What shows while the code loads; the default fits a full view. */
  fallback?: ReactNode;
}) {
  return (
    <PaneErrorBoundary title={title}>
      <Suspense fallback={fallback}>{children}</Suspense>
    </PaneErrorBoundary>
  );
}
