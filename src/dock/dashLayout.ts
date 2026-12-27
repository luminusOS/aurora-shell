import type { DockPosition } from '~/dock/dockOptions.ts';
import type { Rectangle } from '~/shared/geometry.ts';

const STOCK_ICON_SIZES = [16, 22, 24, 32, 48, 64];

/** The point that stays at the edge while something in the dock grows or shrinks. */
export const EDGE_PIVOTS: Record<DockPosition, [number, number]> = {
  bottom: [0.5, 1],
  left: [0, 0.5],
  right: [1, 0.5],
};

export function isVerticalDock(position: DockPosition): boolean {
  return position !== 'bottom';
}

/** Falls back from the configured size to the largest stock size that fits. */
export function selectDashIconSize(
  maxIconSize: number,
  availablePhysicalSize: number,
  scaleFactor: number,
): number {
  const sizes = [...STOCK_ICON_SIZES.filter((size) => size < maxIconSize), maxIconSize];
  return sizes.findLast((size) => size * scaleFactor <= availablePhysicalSize) || sizes[0]!;
}

export function calculateDashPlacement(
  workArea: Rectangle,
  preferredWidth: number,
  preferredHeight: number,
  position: DockPosition,
): Rectangle {
  const width = Math.min(preferredWidth, workArea.width);
  const height = Math.min(preferredHeight, workArea.height);
  const centeredX = workArea.x + Math.round((workArea.width - width) / 2);
  const centeredY = workArea.y + Math.round((workArea.height - height) / 2);

  switch (position) {
    case 'bottom':
      return { x: centeredX, y: workArea.y + workArea.height - height, width, height };
    case 'left':
      return { x: workArea.x, y: centeredY, width, height };
    case 'right':
      return { x: workArea.x + workArea.width - width, y: centeredY, width, height };
  }
}
