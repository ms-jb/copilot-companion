import { lazy } from "react";
import type { ComponentType } from "react";
import type { ViewProps } from "./types";

/**
 * A view or panel whose code downloads when it is first shown. Name the export, so a view file
 * can stay a normal named export:
 *   component: lazyView(() => import("./IssuesView"), "IssuesView")
 * The shell wraps every view and panel in loading and error states (layout/PaneBoundary.tsx).
 */
export function lazyView<K extends string>(
  load: () => Promise<Record<K, ComponentType<ViewProps>>>,
  name: K,
): ComponentType<ViewProps> {
  return lazy<ComponentType<ViewProps>>(async () => ({ default: (await load())[name] }));
}
