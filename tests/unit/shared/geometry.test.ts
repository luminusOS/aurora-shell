import assert from 'node:assert/strict';
import { test } from 'node:test';

import { rectanglesEqual, rectanglesOverlap } from '~/shared/geometry.ts';

const rectangle = (x: number, y: number, width: number, height: number) => ({
  x,
  y,
  width,
  height,
});

test('rectanglesOverlap detects a shared area in both axes', () => {
  const area = rectangle(700, 1030, 600, 50);

  assert.equal(rectanglesOverlap(rectangle(800, 1000, 500, 100), area), true);
  assert.equal(rectanglesOverlap(area, rectangle(0, 0, 1920, 1080)), true);
  assert.equal(rectanglesOverlap(rectangle(0, 0, 500, 500), area), false);
  assert.equal(rectanglesOverlap(rectangle(700, 0, 600, 500), area), false);
});

test('rectanglesOverlap ignores rectangles that only touch', () => {
  const area = rectangle(100, 100, 50, 50);

  assert.equal(rectanglesOverlap(rectangle(50, 100, 50, 50), area), false);
  assert.equal(rectanglesOverlap(rectangle(150, 100, 50, 50), area), false);
  assert.equal(rectanglesOverlap(rectangle(100, 50, 50, 50), area), false);
  assert.equal(rectanglesOverlap(rectangle(100, 150, 50, 50), area), false);
});

test('rectanglesEqual compares every side', () => {
  const area = rectangle(1, 2, 3, 4);

  assert.equal(rectanglesEqual(area, { ...area }), true);
  for (const side of ['x', 'y', 'width', 'height'])
    assert.equal(rectanglesEqual(area, { ...area, [side]: 0 }), false, side);
});
