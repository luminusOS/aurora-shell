import { annotationContains, getDistance } from '~/capture/annotationGeometry.ts';

export type AnnotationTool =
  | 'select'
  | 'pointer'
  | 'freehand'
  | 'arrow'
  | 'rectangle'
  | 'solid-rectangle'
  | 'highlighter'
  | 'text'
  | 'stamp';

export type Point = { x: number; y: number };

/** Something drawn over the screenshot, in stage coordinates. */
export type Annotation = { color: string; width: number; points: Point[] } & (
  | { tool: 'freehand' | 'highlighter' | 'arrow' | 'rectangle' | 'solid-rectangle' }
  | { tool: 'text'; text: string }
  | { tool: 'stamp'; counter: number }
);

type Move = { annotation: Annotation; start: Point; points: Point[] };

const MIN_DRAG_DISTANCE = 2;

export class AnnotationModel {
  color = '#e01b24';
  width = 4;

  private _tool: AnnotationTool = 'select';
  private _annotations: Annotation[] = [];
  private _draft: Annotation | null = null;
  private _move: Move | null = null;

  get tool(): AnnotationTool {
    return this._tool;
  }

  get annotations(): readonly Annotation[] {
    return this._annotations;
  }

  /** The annotations with the one being drawn, which shows up once the pointer moves. */
  get visibleAnnotations(): readonly Annotation[] {
    return this._draft && this._draft.points.length > 1
      ? [...this._annotations, this._draft]
      : this._annotations;
  }

  setTool(tool: AnnotationTool): void {
    this.cancel();
    this._tool = tool;
  }

  /** Uses the tool at a point. Returns whether it has to follow the pointer from there. */
  begin(point: Point): boolean {
    switch (this._tool) {
      case 'select':
      case 'text':
        return false;
      case 'pointer':
        return this._beginMove(point);
      case 'stamp': {
        const counter = this._annotations.filter(({ tool }) => tool === 'stamp').length + 1;
        this._annotations.push({ tool: 'stamp', ...this._startAt(point), counter });
        return false;
      }
      default:
        this._draft = { tool: this._tool, ...this._startAt(point) };
        return true;
    }
  }

  update(point: Point): void {
    if (this._move) {
      const { annotation, start, points } = this._move;
      annotation.points = points.map(({ x, y }) => ({
        x: x + point.x - start.x,
        y: y + point.y - start.y,
      }));
    } else if (this._draft) {
      const { tool, points } = this._draft;
      if (tool !== 'freehand') points.length = 1;
      points.push(point);
    }
  }

  /** Keeps what the pointer drew or moved, except for drawings too small to be intended. */
  finish(): void {
    if (this._draft && isIntended(this._draft)) this._annotations.push(this._draft);
    this._draft = null;
    this._move = null;
  }

  cancel(): void {
    if (this._move) this._move.annotation.points = this._move.points;
    this._move = null;
    this._draft = null;
  }

  addText(point: Point, text: string): void {
    if (!text.trim()) return;

    this._annotations.push({ tool: 'text', ...this._startAt(point), text: text.trim() });
  }

  undo(): void {
    this.cancel();
    this._annotations.pop();
  }

  clear(): void {
    this._annotations = [];
    this._draft = null;
    this._move = null;
  }

  /** What annotations of all kinds have. */
  private _startAt(point: Point): { color: string; width: number; points: Point[] } {
    return { color: this.color, width: this.width, points: [point] };
  }

  private _beginMove(start: Point): boolean {
    const annotation = this._annotations.findLast((item) => annotationContains(item, start));
    if (!annotation) return false;

    this._move = { annotation, start, points: annotation.points };
    return true;
  }
}

function isIntended({ points }: Annotation): boolean {
  return points.some((point) => getDistance(point, points[0]!) >= MIN_DRAG_DISTANCE);
}
