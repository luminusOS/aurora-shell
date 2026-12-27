import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
  createDesktop,
  getDockShape,
  runGlassScenarios,
  showBanner,
  showOsd,
} from '../support/material.js';
import { changeSettings, expect, waitForFrame, waitForLayout } from '../support/testUtils.js';
import { readFrame } from '../support/viewPixels.js';

const DESKTOP = 'rgb(224, 224, 224)';

const { menu } = Main.panel.statusArea.quickSettings;

/** Reads the gray level in the middle of each widget, without what is inside them. */
async function readLevels(shapes) {
  for (const shape of shapes) {
    for (const child of shape.get_children()) child.opacity = 0;
  }
  const [view] = global.stage.peek_stage_views();
  const { pixel } = await readFrame(view);
  return shapes.map((shape) => {
    const { x, y } = shape.get_transformed_extents().get_center();
    const [red, green, blue] = pixel(x, y);
    expect(Math.max(red, green, blue) - Math.min(red, green, blue) <= 2, `${shape} is not gray`);
    return green;
  });
}

function expectLevels(levels, expected, description) {
  const isClose = levels.every((level, index) => Math.abs(level - expected[index]) <= 3);
  expect(isClose, `${description}: the levels are ${levels} instead of ${expected}`);
}

async function mixesTheThemeWithTheDesktop() {
  const { shape: dock, dash } = getDockShape();
  dash._dashContainer.opacity = 0;
  menu.open({ animate: false });
  const { banner, source } = await showBanner();
  const interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });

  for (const [variant, bars, others] of [
    ['light', 230, 244],
    ['dark', 90, 90],
  ]) {
    interfaceSettings.set_string('color-scheme', `prefer-${variant}`);
    await waitForFrame(() => Main.getStyleVariant() === variant, `the ${variant} variant`);
    const osd = showOsd();
    const shapes = [Main.panel, dock, menu.box, banner, osd._hbox];
    await waitForFrame(
      () => shapes.every((shape) => shape.get_paint_opacity() === 255),
      'every surface to appear',
    );
    expectLevels(await readLevels(shapes), [bars, bars, others, others, others], variant);
  }

  source.destroy();
  menu.close({ animate: false });
}

async function followsTheStyle() {
  for (const [style, thickness, opacity, expected] of [
    ['frosty', 0, 0, 90],
    ['glassy', 0, 0, 147],
    ['custom', 0, 0, 171],
    ['custom', 6, 50, 90],
    ['custom', 13, 100, 101],
  ]) {
    changeSettings({
      'shell-background-effects-style': style,
      'shell-background-effects-thickness': thickness,
      'shell-background-effects-opacity': opacity,
    });
    await waitForLayout();
    expectLevels(await readLevels([Main.panel]), [expected], `${style} ${thickness} ${opacity}`);
  }
}

async function darkensWithQuickSettings() {
  menu.open({ animate: false });
  menu._setDimmed(true);
  await waitForFrame(() => !menu._boxPointer.get_transition('@effects.dim.brightness'), 'the dim');
  expectLevels(await readLevels([menu.box]), [54], 'Below a menu of Quick Settings');
  menu._setDimmed(false);
  menu.close({ animate: false });
}

export async function run() {
  createDesktop(DESKTOP);
  // At the bottom, the dock would be behind the on-screen display.
  await runGlassScenarios(
    [mixesTheThemeWithTheDesktop, followsTheStyle, darkensWithQuickSettings],
    {
      'dock-position': 'left',
    },
  );
}
