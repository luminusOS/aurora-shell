import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';

import { setMonitorScales } from '../support/displayConfig.js';
import { getDocks } from '../support/dock.js';
import { findGlass, followUntil, getDockShape, runGlassScenarios } from '../support/material.js';
import { changeSettings, expect, waitForFrame } from '../support/testUtils.js';

const { layoutManager } = Main;

function getGlassDocks() {
  return getDocks().map(({ monitorIndex }) => {
    const dock = getDockShape(monitorIndex);
    return {
      monitor: layoutManager.monitors[monitorIndex],
      ...dock,
      follow: (evaluate, description) =>
        followUntil(evaluate, description, dock.target, dock.shape),
    };
  });
}

const isBlurred = (glass) => glass._capture;

async function blursEachMonitorAtItsScale() {
  for (const { monitor, follow } of getGlassDocks()) {
    const glass = await follow((shown) => shown._capture && shown, `dock ${monitor.index}`);
    const { image, scale } = glass._capture;
    const expected = global.display.get_monitor_scale(monitor.index);
    expect(Math.abs(scale - expected) < 0.01, `The copy has the scale ${scale}, not ${expected}`);
    const radius = glass._look.radius * scale;
    expect(Math.abs(image.radius - radius) < 0.01, `The blur has ${image.radius}, not ${radius}`);
  }
}

async function slidesWithTheDock() {
  for (const { dash, visibility, follow } of getGlassDocks()) {
    visibility.hide();
    await follow(() => !dash.visible, 'the dock to hide');
    visibility.show();
    await follow((glass) => {
      if (glass && dash.opacity > 0) expect(glass._capture, 'The dock came back without its blur');
      return dash.opacity === 255 && dash.translation_y === 0;
    }, 'the dock to return');
  }
}

async function keepsItsBlurWhileTheDockGrows() {
  const [{ shape, follow }] = getGlassDocks();
  await follow(isBlurred, 'the blur');
  const { width } = shape;
  await Scripting.createTestWindow({ width: 320, height: 200 });
  try {
    await follow((glass) => {
      expect(glass._capture, 'The glass lost its blur');
      return shape.width > width + 20;
    }, 'the icon of a new application');
  } finally {
    await Scripting.destroyTestWindows();
  }
  await follow(() => shape.width === width, 'the icon to go away');
}

async function followsTheDockToOtherParents() {
  const [{ target, dash, follow }] = getGlassDocks();
  await follow(() => dash.opacity === 255 && dash.translation_y === 0, 'the dock');
  // The dock goes below the menus of applications in the same way. Mutter does not paint what these
  // cover, so a copy would show the menu.
  for (const parent of [global.window_group, Main.uiGroup]) {
    const glass = findGlass(target);
    target.get_parent().remove_child(target);
    expect(!glass.mapped, 'The glass stays without its dock');
    parent.add_child(target);
    if (parent === Main.uiGroup) await follow(isBlurred, 'the glass in the new parent');
    else await follow((shown) => !shown._capture, 'the glass among the windows');
    expect(findGlass(target) === glass, 'The dock got another glass');
  }

  Main.uiGroup.set_child_below_sibling(target, layoutManager.panelBox);
  await follow(isBlurred, 'the glass in the new position');
}

async function followsTheScaleOfTheMonitors() {
  const glass = findGlass(getGlassDocks()[0].target);
  await setMonitorScales([4 / 3, 1]);
  try {
    const [{ follow, target }] = getGlassDocks();
    await follow((shown) => shown._capture?.scale > 1.3, 'the blur at the new scale');
    expect(findGlass(target) === glass, 'The dock got another glass');
  } finally {
    await setMonitorScales([1, 4 / 3]);
  }
  await blursEachMonitorAtItsScale();
}

async function goesAwayWithTheDock() {
  const { target } = getGlassDocks()[1];
  const glass = findGlass(target);
  let destroyed = false;
  glass.connect('destroy', () => (destroyed = true));
  changeSettings({ 'dock-show-on-all-monitors': false });
  await waitForFrame(() => getDocks().length === 1, 'the dock to go away');
  expect(destroyed, 'The glass outlived its dock');
}

export async function run() {
  await setMonitorScales([1, 4 / 3]);
  await runGlassScenarios(
    [
      blursEachMonitorAtItsScale,
      slidesWithTheDock,
      keepsItsBlurWhileTheDockGrows,
      followsTheDockToOtherParents,
      followsTheScaleOfTheMonitors,
      goesAwayWithTheDock,
    ],
    { 'dock-show-on-all-monitors': true },
  );
}
