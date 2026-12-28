import assert from 'node:assert/strict';
import { test } from 'node:test';

import { calculateDashPlacement, selectDashIconSize } from '~/dock/dashLayout.ts';

const workArea = { x: 100, y: 50, width: 1000, height: 700 };

test('dash placement: centers the dock along each screen edge', () => {
  assert.deepEqual(calculateDashPlacement(workArea, 400, 80, 'bottom'), {
    x: 400,
    y: 670,
    width: 400,
    height: 80,
  });
  assert.deepEqual(calculateDashPlacement(workArea, 80, 400, 'left'), {
    x: 100,
    y: 200,
    width: 80,
    height: 400,
  });
  assert.deepEqual(calculateDashPlacement(workArea, 80, 400, 'right'), {
    x: 1020,
    y: 200,
    width: 80,
    height: 400,
  });
});

test('dash placement: keeps an oversized dock inside the work area', () => {
  assert.deepEqual(calculateDashPlacement(workArea, 1200, 80, 'bottom'), {
    x: 100,
    y: 670,
    width: 1000,
    height: 80,
  });
  assert.deepEqual(calculateDashPlacement(workArea, 80, 900, 'right'), {
    x: 1020,
    y: 50,
    width: 80,
    height: 700,
  });
});

test('dash icon size: uses the configured size when it fits', () => {
  assert.equal(selectDashIconSize(40, 40, 1), 40);
  assert.equal(selectDashIconSize(48, 200, 1), 48);
  assert.equal(selectDashIconSize(64, 128, 2), 64);
});

test('dash icon size: falls back through the stock sizes when space is limited', () => {
  assert.equal(selectDashIconSize(40, 31, 1), 24);
  assert.equal(selectDashIconSize(64, 47, 1), 32);
  assert.equal(selectDashIconSize(40, 70, 2), 32);
  assert.equal(selectDashIconSize(64, 96, 2), 48);
  assert.equal(selectDashIconSize(64, 8, 1), 16);
});
