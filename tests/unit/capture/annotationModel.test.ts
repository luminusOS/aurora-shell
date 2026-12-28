import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AnnotationModel, type AnnotationTool, type Point } from '~/capture/annotationModel.ts';

const SHAPES = ['freehand', 'highlighter', 'arrow', 'rectangle', 'solid-rectangle'] as const;

test('annotation model keeps strokes and ignores drags too small to be intended', () => {
  const model = new AnnotationModel();
  draw(model, 'freehand', { x: 10, y: 10 }, { x: 11, y: 10 });
  assert.equal(model.annotations.length, 0);

  draw(model, 'freehand', { x: 10, y: 10 }, { x: 20, y: 25 }, { x: 10, y: 10 });
  assert.deepEqual(model.annotations, [
    {
      tool: 'freehand',
      color: '#e01b24',
      width: 4,
      points: [
        { x: 10, y: 10 },
        { x: 20, y: 25 },
        { x: 10, y: 10 },
      ],
    },
  ]);
});

test('annotation model keeps only both ends of the other shapes', () => {
  for (const tool of SHAPES.slice(1)) {
    const model = new AnnotationModel();
    draw(model, tool, { x: 4, y: 8 }, { x: 20, y: 20 }, { x: 40, y: 32 });
    assert.equal(model.annotations[0]?.tool, tool);
    assert.deepEqual(model.annotations[0].points, [
      { x: 4, y: 8 },
      { x: 40, y: 32 },
    ]);
  }
});

test('annotation model shows a drawing once the pointer moves', () => {
  const model = new AnnotationModel();
  model.setTool('rectangle');
  model.begin({ x: 10, y: 10 });
  assert.deepEqual(model.visibleAnnotations, []);

  model.update({ x: 30, y: 30 });
  assert.equal(model.visibleAnnotations.length, 1);
  assert.deepEqual(model.annotations, []);

  model.cancel();
  assert.deepEqual(model.visibleAnnotations, []);
});

test('annotation model uses the color and width of the moment', () => {
  const model = new AnnotationModel();
  draw(model, 'arrow', { x: 0, y: 0 }, { x: 10, y: 10 });
  model.color = '#ffffff';
  model.width = 16;
  draw(model, 'arrow', { x: 0, y: 0 }, { x: 10, y: 10 });

  const styles = model.annotations.map(({ color, width }) => [color, width]);
  assert.deepEqual(styles, [
    ['#e01b24', 4],
    ['#ffffff', 16],
  ]);
});

test('annotation model supports text, numbered markers, undo and clear', () => {
  const model = new AnnotationModel();
  model.addText({ x: 2, y: 3 }, '   ');
  assert.equal(model.annotations.length, 0);
  model.addText({ x: 2, y: 3 }, '  hello  ');
  assert.equal(getDetail(model, 0), 'hello');

  model.setTool('stamp');
  model.begin({ x: 10, y: 20 });
  model.begin({ x: 30, y: 40 });
  assert.equal(getDetail(model, 2), 2);
  model.undo();
  assert.equal(model.annotations.length, 2);
  model.begin({ x: 50, y: 60 });
  assert.equal(getDetail(model, 2), 2);

  model.clear();
  assert.equal(model.annotations.length, 0);
  model.begin({ x: 1, y: 1 });
  assert.equal(getDetail(model, 0), 1);
});

test('only the tools that draw or move something follow the pointer', () => {
  const model = new AnnotationModel();
  for (const tool of ['select', 'text', 'stamp'] as const) {
    model.setTool(tool);
    assert.equal(model.begin({ x: 10, y: 10 }), false);
  }

  for (const tool of [...SHAPES, 'pointer'] as const) {
    model.setTool(tool);
    assert.equal(model.begin({ x: 10, y: 10 }), true);
  }
});

test('pointer tool ignores empty space', () => {
  const model = new AnnotationModel();
  draw(model, 'rectangle', { x: 10, y: 10 }, { x: 20, y: 20 });
  model.setTool('pointer');
  assert.equal(model.begin({ x: 40, y: 15 }), false);
  assert.equal(model.begin({ x: 15, y: 40 }), false);
});

test('pointer tool moves every kind of annotation', () => {
  for (const tool of SHAPES) {
    const model = new AnnotationModel();
    draw(model, tool, { x: 10, y: 10 }, { x: 20, y: 20 });
    assertMoves(model, { x: 15, y: 15 });
  }

  const text = new AnnotationModel();
  text.addText({ x: 10, y: 10 }, 'Aurora');
  assertMoves(text, { x: 20, y: 20 });

  const stamp = new AnnotationModel();
  stamp.setTool('stamp');
  stamp.begin({ x: 10, y: 10 });
  assertMoves(stamp, { x: 10, y: 10 });
});

test('pointer tool moves the topmost annotation and restores a cancelled drag', () => {
  const model = new AnnotationModel();
  draw(model, 'solid-rectangle', { x: 0, y: 0 }, { x: 30, y: 30 });
  draw(model, 'solid-rectangle', { x: 10, y: 10 }, { x: 40, y: 40 });
  const [first, second] = model.annotations.map(({ points }) => points);

  model.setTool('pointer');
  model.begin({ x: 20, y: 20 });
  model.update({ x: 25, y: 27 });
  assert.deepEqual(model.annotations[0]!.points, first);
  assert.deepEqual(model.annotations[1]!.points, [
    { x: 15, y: 17 },
    { x: 45, y: 47 },
  ]);

  model.setTool('rectangle');
  assert.deepEqual(model.annotations[1]!.points, second);
});

function draw(model: AnnotationModel, tool: AnnotationTool, ...points: Point[]): void {
  model.setTool(tool);
  model.begin(points[0]!);
  for (const point of points.slice(1)) model.update(point);
  model.finish();
}

function assertMoves(model: AnnotationModel, { x, y }: Point): void {
  const before = model.annotations[0]!.points;
  draw(model, 'pointer', { x, y }, { x: x + 7, y: y - 3 });
  assert.deepEqual(
    model.annotations[0]!.points,
    before.map((point) => ({ x: point.x + 7, y: point.y - 3 })),
  );
}

function getDetail(model: AnnotationModel, index: number): string | number | null {
  const annotation = model.annotations[index]!;
  if (annotation.tool === 'text') return annotation.text;
  if (annotation.tool === 'stamp') return annotation.counter;
  return null;
}
