import assert from 'node:assert/strict';
import { test } from 'node:test';

import { argbToRgba, isSymbolic, paint } from '~/desktop/trayIcons/symbolicPixels.ts';

function repeat(count: number, ...pixel: number[]): number[] {
  return Array.from({ length: count }, () => pixel).flat();
}

function classify(...pixels: number[][]): boolean {
  return isSymbolic(new Uint8Array(pixels.flat()));
}

test('an image in one tone of gray is symbolic', () => {
  assert.equal(classify([250, 250, 251, 255], [248, 250, 249, 255]), true);
  assert.equal(classify([40, 42, 41, 255]), true);
});

test('a colorful image is not symbolic', () => {
  assert.equal(classify([255, 0, 0, 255], [0, 255, 0, 255]), false);
});

test('an image in several tones of gray is not symbolic', () => {
  const shieldWithLettering = [repeat(2, 250, 250, 250, 255), [30, 30, 30, 255]];
  assert.equal(classify(...shieldWithLettering), false);

  const shadedCube = [
    [230, 230, 230, 255],
    [170, 170, 170, 255],
    [110, 110, 110, 255],
  ];
  assert.equal(classify(...shadedCube), false);
});

test('translucent pixels do not count, as they are only edges', () => {
  assert.equal(classify(repeat(20, 250, 250, 250, 255), repeat(20, 10, 10, 10, 40)), true);
});

test('a few stray pixels do not make a difference', () => {
  assert.equal(classify(repeat(48, 250, 250, 250, 255), [20, 20, 20, 255]), true);
  assert.equal(classify(repeat(48, 250, 250, 250, 255), repeat(5, 20, 20, 20, 255)), false);
});

test('a transparent image is not symbolic', () => {
  assert.equal(classify([0, 0, 0, 0], [0, 0, 0, 0]), false);
});

test('ARGB pixels are converted to RGBA', () => {
  const argb = new Uint8Array([10, 1, 2, 3, 20, 4, 5, 6]);
  assert.deepEqual([...argbToRgba(argb)], [1, 2, 3, 10, 4, 5, 6, 20]);
});

test('painting keeps the alpha of each pixel', () => {
  const rgba = new Uint8Array([1, 2, 3, 10, 4, 5, 6, 20]);
  assert.deepEqual([...paint(rgba, [48, 49, 50])], [48, 49, 50, 10, 48, 49, 50, 20]);
});
