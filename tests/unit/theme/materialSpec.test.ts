import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getMaterialLook } from '~/theme/material/materialSpec.internal.ts';

const round = (value: number) => Number(value.toFixed(3));

test('the presets look like those of COSMIC, whatever the custom values are', () => {
  for (const custom of [
    { thickness: 0, opacity: 0 },
    { thickness: 13, opacity: 1 },
  ]) {
    const [frosty, glassy] = [getMaterialLook('frosty', custom), getMaterialLook('glassy', custom)];
    assert.deepEqual([frosty.radius, round(frosty.tintOpacity)], [49.4, 0.762]);
    assert.deepEqual([glassy.radius, round(glassy.tintOpacity)], [43, 0.442]);
  }
});

test('the custom style reaches both ends of its sliders', () => {
  const getOpacity = (thickness: number, opacity: number) =>
    round(getMaterialLook('custom', { thickness, opacity }).tintOpacity);
  assert.deepEqual([getOpacity(0, 0), getOpacity(0, 0.5), getOpacity(0, 1)], [0.3, 0.9, 1]);
  assert.deepEqual([getOpacity(13, 0), getOpacity(13, 0.5), getOpacity(13, 1)], [0, 0.6, 0.7]);
});

test('each step of the frost blurs more than the last', () => {
  const steps = Array.from({ length: 14 }, (_step, thickness) => thickness);
  const radii = steps.map((thickness) => getMaterialLook('custom', { thickness, opacity: 0.5 }));
  for (const [index, { radius }] of radii.slice(1).entries())
    assert.ok(radius > radii[index]!.radius, `step ${index + 1} has the radius ${radius}`);
});
