import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  calculateWindowPreviewLayout,
  PREVIEW_GRID_SPACING,
  PREVIEW_MAX_HEIGHT,
  PREVIEW_MAX_WIDTH,
} from '../../../src/dock/windowPreviewLayout.ts';

test('bottom dock keeps 1 to 4 windows in a single horizontal row on 1080p', () => {
  for (const windowCount of [1, 2, 3, 4]) {
    const layout = calculateWindowPreviewLayout({
      windowCount,
      workAreaWidth: 1920,
      workAreaHeight: 1040,
      scaleFactor: 1,
      vertical: false,
    });
    assert.equal(layout.columns, windowCount);
    assert.equal(layout.rows, 1);
    assert.equal(layout.needsScroll, false);
  }
});

test('bottom dock balances 5 and 6 windows into two tidy rows without orphans', () => {
  for (const windowCount of [5, 6]) {
    const layout = calculateWindowPreviewLayout({
      windowCount,
      workAreaWidth: 1920,
      workAreaHeight: 1040,
      scaleFactor: 1,
      vertical: false,
    });
    assert.equal(layout.columns, 3);
    assert.equal(layout.rows, 2);
    assert.equal(layout.needsScroll, false);
  }
});

test('bottom dock enables vertical scrolling once many windows exceed viewport height', () => {
  const layout = calculateWindowPreviewLayout({
    windowCount: 16,
    workAreaWidth: 1280,
    workAreaHeight: 720,
    scaleFactor: 1,
    vertical: false,
  });
  assert.equal(layout.columns, 3);
  assert.equal(layout.rows, 6);
  assert.equal(layout.needsScroll, true);
  assert.ok(layout.maxScrollHeight > 0);
});

test('side dock keeps short window lists in one vertical column and expands for many windows', () => {
  const two = calculateWindowPreviewLayout({
    windowCount: 2,
    workAreaWidth: 1280,
    workAreaHeight: 688,
    scaleFactor: 1,
    vertical: true,
  });
  assert.equal(two.columns, 1);
  assert.equal(two.rows, 2);
  assert.equal(two.needsScroll, false);

  const many = calculateWindowPreviewLayout({
    windowCount: 10,
    workAreaWidth: 1920,
    workAreaHeight: 1040,
    scaleFactor: 1,
    vertical: true,
  });
  assert.equal(many.columns, 3);
  assert.equal(many.rows, 4);
  assert.equal(many.needsScroll, true);
});

test('HiDPI scale factor keeps popup within logical work area while scaling preview pixels', () => {
  const layout = calculateWindowPreviewLayout({
    windowCount: 8,
    workAreaWidth: 2880,
    workAreaHeight: 1800,
    scaleFactor: 2,
    vertical: false,
  });
  assert.equal(layout.previewMaxWidth, PREVIEW_MAX_WIDTH * 2);
  assert.equal(layout.previewMaxHeight, PREVIEW_MAX_HEIGHT * 2);

  const totalLogicalWidth =
    (layout.columns * layout.cellWidth) / 2 + (layout.columns - 1) * PREVIEW_GRID_SPACING;
  assert.ok(totalLogicalWidth <= 1440 * 0.8);
});
