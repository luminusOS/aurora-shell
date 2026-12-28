import assert from 'node:assert/strict';
import test from 'node:test';

import { placeBelow, placeNearPointer } from '~/clipboard/clipboardPosition.ts';

const AREA = { x: 0, y: 24, width: 1280, height: 696 };
const SIZE = { width: 360, height: 480 };

test('the panel opens below and to the right of the pointer', () => {
  assert.deepEqual(placeNearPointer(200, 120, AREA), { x: 212, y: 132, ...SIZE });
});

test('without room there, the panel opens above and to the left of the pointer', () => {
  assert.deepEqual(placeNearPointer(1260, 700, AREA), { x: 888, y: 208, ...SIZE });
});

test('each direction depends only on its own room', () => {
  assert.deepEqual(placeNearPointer(1260, 120, AREA), { x: 888, y: 132, ...SIZE });
  assert.deepEqual(placeNearPointer(200, 700, AREA), { x: 212, y: 208, ...SIZE });
});

test('the panel stays inside of an area where it fits on no side of the pointer', () => {
  const area = { x: 100, y: 50, width: 500, height: 600 };
  assert.deepEqual(placeNearPointer(350, 350, area), { x: 112, y: 62, ...SIZE });
});

test('the panel shrinks in a small area', () => {
  const area = { x: 50, y: 50, width: 240, height: 260 };
  assert.deepEqual(placeNearPointer(80, 80, area), { x: 62, y: 62, width: 216, height: 236 });
});

test('the panel is centered below its button', () => {
  const button = { x: 600, y: 0, width: 40, height: 24 };
  assert.deepEqual(placeBelow(button, AREA), { x: 440, y: 36, ...SIZE });
});

test('a button near the edge does not push the panel out of the area', () => {
  const button = { x: 1240, y: 0, width: 40, height: 24 };
  assert.deepEqual(placeBelow(button, AREA), { x: 908, y: 36, ...SIZE });
});
