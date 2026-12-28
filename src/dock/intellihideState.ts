import { rectanglesOverlap, type Rectangle } from '~/shared/geometry.ts';

export interface DockWindow {
  frame: Rectangle;
  focused: boolean;
  fullscreen: boolean;
}

/**
 * Decides whether the windows of a monitor, ordered from bottom to top, leave no room for the dock.
 *
 * Only the focused window counts, or the topmost one when the focus is on another monitor. A small
 * window therefore keeps the dock visible while it is above a maximized or fullscreen one.
 */
export function isDockBlocked(
  windows: DockWindow[],
  dock: Rectangle,
  monitorFullscreen: boolean,
): boolean {
  const window = windows.find(({ focused }) => focused) || windows.at(-1);
  if (!window) return monitorFullscreen;

  return window.fullscreen || rectanglesOverlap(window.frame, dock);
}
