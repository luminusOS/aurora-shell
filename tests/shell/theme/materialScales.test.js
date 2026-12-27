import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { setMonitorScales } from '../support/displayConfig.js';
import { createDesktop, loadGlass } from '../support/material.js';
import {
  ensureOverviewHidden,
  expect,
  EXTENSION_UUID,
  runScenarios,
  waitForExtension,
  waitForLayout,
} from '../support/testUtils.js';
import { readFrame } from '../support/viewPixels.js';

/** Scales that Mutter offers for a monitor of 1920×1080. */
const SCALES = [1, 1.25, 4 / 3, 1.5, 5 / 3, 2];
/** Blurs too little to notice, so that the glass has to look like what is behind it. */
const CLEAR = { radius: 0.01, tintOpacity: 0 };
/** Difference that the grain of the glass may make. */
const TOLERANCE = 5;

/** Draws a pattern that shows whether something moved by one pixel. */
function drawPattern(desktop, x, y) {
  const size = 7;
  for (let row = 0; row < 24; row++) {
    for (let column = row % 2; column < 48; column += 2) {
      const square = new St.Widget({ style: 'background-color: white;' });
      square.set_position(x + column * size, y + row * size);
      square.set_size(size, size);
      desktop.add_child(square);
    }
  }
}

/** Finds a pixel of the shape, or right around it, that differs between two frames. */
function findDifference(before, after, { x, y, width, height }, scale) {
  for (let pointY = y - 2; pointY < y + height + 2; pointY += 1 / scale) {
    for (let pointX = x - 2; pointX < x + width + 2; pointX += 1 / scale) {
      const [expected, color] = [before, after].map(({ pixel }) => pixel(pointX, pointY));
      if (color.some((channel, index) => Math.abs(channel - expected[index]) > TOLERANCE))
        return `${pointX},${pointY} is ${color} instead of ${expected}`;
    }
  }
  return null;
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  await ensureOverviewHidden();
  await setMonitorScales([1, 1]);
  const { x, y } = Main.layoutManager.monitors[1];
  drawPattern(createDesktop('black'), x + 80, y + 80);
  const createGlass = await loadGlass();

  const shapes = [
    { x: x + 100, y: y + 100, width: 240, height: 100 },
    // Places like those of an animated menu.
    { x: x + 100.3, y: y + 100.6, width: 200.5, height: 90.25 },
  ].map((area) => ({ area, shape: new St.Widget({ ...area, style: 'border-radius: 16px;' }) }));
  for (const item of shapes) {
    Main.uiGroup.add_child(item.shape);
    item.glass = createGlass(item.shape);
  }

  // The glass stays the same while the monitor below it changes.
  const looksLikeWhatIsBehindIt = async (scale) => {
    await setMonitorScales([1, scale]);
    const view = global.stage.peek_stage_views().find(({ layout }) => layout.x === x);
    for (const { glass, area } of shapes) {
      await waitForLayout();
      const before = await readFrame(view);
      const after = await readFrame(view, () => glass.setLook(CLEAR));
      expect(glass._capture, 'The glass has no blur');
      const difference = findDifference(before, after, area, scale);
      expect(!difference, `${difference}, in the area ${Object.values(area)}`);
      glass.setLook(null);
    }
  };
  await runScenarios(
    SCALES.map((scale) =>
      Object.defineProperty(() => looksLikeWhatIsBehindIt(scale), 'name', { value: `${scale}×` }),
    ),
  );
}
