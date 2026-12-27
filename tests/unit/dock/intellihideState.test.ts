import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isDockBlocked, type DockWindow } from '~/dock/intellihideState.ts';

const dock = { x: 700, y: 1030, width: 600, height: 50 };

const small: DockWindow = {
  frame: { x: 100, y: 100, width: 500, height: 300 },
  focused: false,
  fullscreen: false,
};
const covering: DockWindow = {
  frame: { x: 800, y: 1000, width: 500, height: 100 },
  focused: false,
  fullscreen: false,
};
const fullscreen: DockWindow = {
  frame: { x: 0, y: 0, width: 1920, height: 1080 },
  focused: false,
  fullscreen: true,
};

test('isDockBlocked follows whether the only window covers the dock', () => {
  assert.equal(isDockBlocked([covering], dock, false), true);
  assert.equal(isDockBlocked([small], dock, false), false);
});

test('isDockBlocked follows the focused window, even below others', () => {
  assert.equal(isDockBlocked([{ ...small, focused: true }, fullscreen], dock, true), false);
  assert.equal(isDockBlocked([{ ...covering, focused: true }, small], dock, false), true);
});

test('isDockBlocked follows the topmost window when the focus is on another monitor', () => {
  assert.equal(isDockBlocked([fullscreen, small], dock, true), false);
  assert.equal(isDockBlocked([small, fullscreen], dock, true), true);
});

test('isDockBlocked falls back to the fullscreen state of a monitor without windows', () => {
  assert.equal(isDockBlocked([], dock, true), true);
  assert.equal(isDockBlocked([], dock, false), false);
});
