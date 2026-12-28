import type { Point } from '~/capture/annotationModel.ts';
import { rectanglesOverlap, type Rectangle, type Size } from '~/shared/geometry.ts';

export const CAPTURE_MARGIN = 12;

/**
 * Centers the toolbar above the selection, or below it when there is no room, and keeps it clear
 * of the Shell's own panel.
 */
export function placeToolbar(
  toolbar: Size,
  selection: Rectangle,
  monitor: Rectangle,
  shellPanel: Rectangle,
): Point {
  const right = monitor.x + monitor.width - toolbar.width;
  const center = selection.x + (selection.width - toolbar.width) / 2;
  const x = Math.max(monitor.x, Math.min(center, right));

  const above = selection.y - CAPTURE_MARGIN - toolbar.height;
  const below = selection.y + selection.height + CAPTURE_MARGIN;
  const bottom = monitor.y + monitor.height - toolbar.height;
  const y = above >= monitor.y ? above : Math.min(below, bottom);

  if (!rectanglesOverlap({ x, y, ...toolbar }, shellPanel)) return { x, y };

  return { x, y: shellPanel.y - CAPTURE_MARGIN - toolbar.height };
}

/**
 * Centers the OCR panel below or above the image or the toolbar, clear of the toolbar and the
 * Shell's own panel. It only covers the image when there is no room around it.
 */
export function placeOcrPanel(
  panel: Size,
  image: Rectangle,
  monitor: Rectangle,
  toolbar: Rectangle,
  shellPanel: Rectangle,
): Point {
  const left = monitor.x + CAPTURE_MARGIN;
  const right = monitor.x + monitor.width - CAPTURE_MARGIN - panel.width;
  const top = monitor.y + CAPTURE_MARGIN;
  const bottom = monitor.y + monitor.height - CAPTURE_MARGIN - panel.height;

  const center = image.x + (image.width - panel.width) / 2;
  const x = Math.round(Math.max(left, Math.min(center, right)));
  const candidates = [image, toolbar].flatMap(({ y, height }) => [
    Math.round(y + height + CAPTURE_MARGIN),
    Math.round(y - CAPTURE_MARGIN - panel.height),
  ]);
  const isClearOf = (y: number, obstacles: Rectangle[]): boolean =>
    y >= top &&
    y <= bottom &&
    !obstacles.some((obstacle) => rectanglesOverlap({ x, y, ...panel }, obstacle));

  const y =
    candidates.find((y) => isClearOf(y, [image, toolbar, shellPanel])) ||
    candidates.find((y) => isClearOf(y, [toolbar, shellPanel])) ||
    top;
  return { x, y };
}
