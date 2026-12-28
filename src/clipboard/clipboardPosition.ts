import type { Rectangle, Size } from '~/shared/geometry.ts';

const WIDTH = 360;
const HEIGHT = 480;
const MARGIN = 12;

/** Places the panel after the pointer or, without room for it, before the pointer. */
export function placeNearPointer(x: number, y: number, workArea: Rectangle): Rectangle {
  const { width, height } = fitSize(workArea);
  return {
    x: placeBeside(x, width, workArea.x, workArea.width),
    y: placeBeside(y, height, workArea.y, workArea.height),
    width,
    height,
  };
}

/** Places the panel centered below a button of the top bar. */
export function placeBelow(anchor: Rectangle, workArea: Rectangle): Rectangle {
  const { width, height } = fitSize(workArea);
  return {
    x: keepInside(anchor.x + (anchor.width - width) / 2, width, workArea.x, workArea.width),
    y: keepInside(anchor.y + anchor.height + MARGIN, height, workArea.y, workArea.height),
    width,
    height,
  };
}

function fitSize(workArea: Rectangle): Size {
  return {
    width: Math.min(WIDTH, workArea.width - 2 * MARGIN),
    height: Math.min(HEIGHT, workArea.height - 2 * MARGIN),
  };
}

function placeBeside(pointer: number, size: number, start: number, length: number): number {
  const after = pointer + MARGIN;
  const fits = after + size + MARGIN <= start + length;
  return keepInside(fits ? after : pointer - MARGIN - size, size, start, length);
}

function keepInside(position: number, size: number, start: number, length: number): number {
  const last = start + length - MARGIN - size;
  return Math.round(Math.max(start + MARGIN, Math.min(position, last)));
}
