import type { Annotation, Point } from '~/capture/annotationModel.ts';

const HIT_MARGIN = 6;
const AVERAGE_LETTER_WIDTH = 0.65;

export function getEnds({ points }: Annotation): [start: Point, end: Point] {
  return [points[0]!, points.at(-1)!];
}

export function getStrokeWidth({ tool, width }: Annotation): number {
  return tool === 'highlighter' ? width * 4 : width;
}

export function getFontSize({ width }: Annotation): number {
  return Math.max(16, width * 4);
}

export function getStampRadius({ width }: Annotation): number {
  return Math.max(12, width * 2.5);
}

/** The line that draws a freehand, highlighter or arrow annotation. */
export function getLine(annotation: Annotation): readonly Point[] {
  if (annotation.tool !== 'arrow') return annotation.points;

  const [start, end] = getEnds(annotation);
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  const length = Math.max(10, annotation.width * 3);
  const [left, right] = [angle - Math.PI / 6, angle + Math.PI / 6].map((side) => ({
    x: end.x - length * Math.cos(side),
    y: end.y - length * Math.sin(side),
  }));
  return [start, end, left!, end, right!];
}

/** Whether a click at the point, or close to it, picks the annotation. */
export function annotationContains(annotation: Annotation, point: Point): boolean {
  const [start, end] = getEnds(annotation);
  const margin = HIT_MARGIN + getStrokeWidth(annotation) / 2;

  switch (annotation.tool) {
    case 'rectangle':
    case 'solid-rectangle':
      return isBetween(point, start, end, margin);
    case 'text': {
      const size = getFontSize(annotation);
      const lines = annotation.text.split('\n');
      const letters = Math.max(...lines.map((line) => line.length));
      const corner = {
        x: start.x + letters * size * AVERAGE_LETTER_WIDTH,
        y: start.y + lines.length * size,
      };
      return isBetween(point, start, corner, margin);
    }
    case 'stamp':
      return getDistance(point, start) <= getStampRadius(annotation) + HIT_MARGIN;
    default:
      return getDistanceToLine(point, getLine(annotation)) <= margin;
  }
}

function isBetween(point: Point, first: Point, last: Point, margin: number): boolean {
  return (
    point.x >= Math.min(first.x, last.x) - margin &&
    point.x <= Math.max(first.x, last.x) + margin &&
    point.y >= Math.min(first.y, last.y) - margin &&
    point.y <= Math.max(first.y, last.y) + margin
  );
}

function getDistanceToLine(point: Point, line: readonly Point[]): number {
  let distance = Infinity;
  for (let index = 1; index < line.length; index++)
    distance = Math.min(distance, getDistanceToSegment(point, line[index - 1]!, line[index]!));
  return distance;
}

function getDistanceToSegment(point: Point, start: Point, end: Point): number {
  const deltaX = end.x - start.x;
  const deltaY = end.y - start.y;
  const lengthSquared = deltaX ** 2 + deltaY ** 2;
  if (lengthSquared === 0) return getDistance(point, start);

  const projection = ((point.x - start.x) * deltaX + (point.y - start.y) * deltaY) / lengthSquared;
  const nearest = Math.max(0, Math.min(1, projection));
  return getDistance(point, { x: start.x + nearest * deltaX, y: start.y + nearest * deltaY });
}

export function getDistance(first: Point, second: Point): number {
  return Math.hypot(first.x - second.x, first.y - second.y);
}
