import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeOcrPanel, placeToolbar } from '~/capture/capturePlacement.ts';
import type { Rectangle } from '~/shared/geometry.ts';

const toolbar = { width: 600, height: 48 };
const monitor = { x: 0, y: 0, width: 1920, height: 1080 };
const panel = { x: 700, y: 850, width: 520, height: 200 };

test('toolbar goes centered above the selection', () => {
  const selection = { x: 500, y: 300, width: 800, height: 500 };
  assert.deepEqual(placeToolbar(toolbar, selection, monitor, panel), { x: 600, y: 240 });
});

test('toolbar goes below selections that have no room above', () => {
  const selection = { x: 500, y: 59, width: 800, height: 200 };
  assert.deepEqual(placeToolbar(toolbar, selection, monitor, panel), { x: 600, y: 271 });
});

test('toolbar stays inside the monitor', () => {
  const left = { x: 20, y: 300, width: 100, height: 100 };
  assert.deepEqual(placeToolbar(toolbar, left, monitor, panel), { x: 0, y: 240 });

  const right = { x: 1800, y: 300, width: 100, height: 100 };
  assert.deepEqual(placeToolbar(toolbar, right, monitor, panel), { x: 1320, y: 240 });

  const tall = { x: 0, y: 0, width: 100, height: 1080 };
  assert.deepEqual(placeToolbar(toolbar, tall, monitor, panel), { x: 0, y: 1032 });
});

test('toolbar goes above the panel of the Shell instead of covering it', () => {
  const below = { x: 500, y: 10, width: 800, height: 900 };
  assert.deepEqual(placeToolbar(toolbar, below, monitor, panel), { x: 600, y: 790 });

  const above = { x: 500, y: 1000, width: 800, height: 60 };
  assert.deepEqual(placeToolbar(toolbar, above, monitor, panel), { x: 600, y: 790 });
});

test('toolbar goes to the monitor of the selection', () => {
  const external = { x: -1600, y: -200, width: 1600, height: 900 };
  const selection = { x: -1500, y: -100, width: 200, height: 200 };
  assert.deepEqual(placeToolbar(toolbar, selection, external, panel), { x: -1600, y: -160 });
});

const ocrPanel = { width: 80, height: 40 };
const placeWithToolbar = (
  image: Rectangle,
  position = placeToolbar(toolbar, image, monitor, panel),
) => placeOcrPanel(ocrPanel, image, monitor, { ...position, ...toolbar }, panel);

test('OCR panel goes centered below the image', () => {
  const image = { x: 800, y: 300, width: 300, height: 200 };
  assert.deepEqual(placeWithToolbar(image), { x: 910, y: 512 });
});

test('OCR panel goes to the other side of a toolbar that is beside the image', () => {
  const top = { x: 800, y: 20, width: 300, height: 200 };
  assert.deepEqual(placeWithToolbar(top), { x: 910, y: 292 });

  const bottom = { x: 100, y: 800, width: 300, height: 260 };
  assert.deepEqual(placeWithToolbar(bottom), { x: 210, y: 688 });
});

test('OCR panel does not cover the panel of the Shell', () => {
  const image = { x: 800, y: 300, width: 300, height: 520 };
  assert.deepEqual(placeWithToolbar(image), { x: 910, y: 188 });
});

test('OCR panel covers an image of the whole screen instead of the controls', () => {
  assert.deepEqual(placeWithToolbar(monitor, { x: 660, y: 12 }), { x: 920, y: 72 });
  assert.deepEqual(placeWithToolbar(monitor, { x: 660, y: 1032 }), { x: 920, y: 12 });
});

test('OCR panel stays inside the monitor', () => {
  const left = { x: 0, y: 300, width: 20, height: 100 };
  assert.deepEqual(placeWithToolbar(left), { x: 12, y: 412 });

  const right = { x: 1900, y: 300, width: 20, height: 100 };
  assert.deepEqual(placeWithToolbar(right), { x: 1828, y: 412 });
});
