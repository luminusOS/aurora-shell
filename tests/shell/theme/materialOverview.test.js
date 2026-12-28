import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { setMonitorScales } from '../support/displayConfig.js';
import { getDocks } from '../support/dock.js';
import {
  countCaptures,
  findGlass,
  getOverviewWallpapers,
  runGlassScenarios,
} from '../support/material.js';
import { expect, waitForFrame, waitForLayout, waitForTiming } from '../support/testUtils.js';
import { readFrame } from '../support/viewPixels.js';
import { closeWindows, openWindow, showWorkspace } from '../support/windows.js';

/** The level of the wallpaper, which is a plain gray. */
const WALLPAPER = 224;
const LARGE = { width: 900, height: 600 };

const { layoutManager, overview } = Main;
const { controls } = overview._overview;
const interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });

/** Makes a change in the overview, and waits until nothing moves. */
async function change(callback) {
  callback();
  await waitForLayout();
  await waitForFrame(
    () =>
      !controls._stateAdjustment.get_transition('value') &&
      !controls._workspaceAdjustment.get_transition('value') &&
      !controls._searchController.get_transition('opacity'),
    'the overview to rest',
  );
}

async function useVariant(variant) {
  interfaceSettings.set_string('color-scheme', `prefer-${variant}`);
  await waitForFrame(() => Main.getStyleVariant() === variant, `the ${variant} variant`);
}

async function blursTheWallpaperBelowItsColor() {
  const [wallpaper] = getOverviewWallpapers();
  const { width, height } = wallpaper;
  const half = new St.Widget({ style: 'background-color: black;' });
  half.set_size(width / 2, height);
  wallpaper.add_child(half);
  // The Shell adds another wallpaper for each variant.
  wallpaper.connect('child-added', () => wallpaper.set_child_above_sibling(half, null));
  await change(() => overview.show());
  controls.opacity = 0;

  const [view] = global.stage.peek_stage_views();
  for (const [variant, color] of [
    ['dark', 34],
    ['light', 250],
  ]) {
    await useVariant(variant);
    const { pixel } = await readFrame(view);
    const levels = [0.1, 0.5, 0.9].map((place) => pixel(width * place, height / 2)[1]);
    const expected = [0, WALLPAPER / 2, WALLPAPER].map((level) => 0.76 * color + 0.24 * level);
    const isClose = levels.every((level, index) => Math.abs(level - expected[index]) <= 4);
    expect(isClose, `${variant}: the levels are ${levels} instead of ${expected}`);
  }
  controls.opacity = 255;
}

function expectCoveredMonitors() {
  const describe = ({ x, y, width, height }) => `${width}x${height} at ${x},${y}`;
  const wallpapers = getOverviewWallpapers().map(describe).join(' and ');
  const monitors = layoutManager.monitors.map(describe).join(' and ');
  expect(wallpapers === monitors, `There is ${wallpapers} for the monitors ${monitors}`);
  for (const wallpaper of getOverviewWallpapers()) {
    const { x, y } = wallpaper.get_first_child();
    expect(x === 0 && y === 0, `A wallpaper is ${x},${y} away from its monitor`);
  }
}

async function coversEachMonitor() {
  expectCoveredMonitors();
  try {
    for (const scales of [[4 / 3, 1], [1]]) {
      await setMonitorScales(scales);
      expectCoveredMonitors();
    }
  } finally {
    await setMonitorScales([1, 1]);
  }
  expectCoveredMonitors();
}

async function followsTheScaleOfTheTheme() {
  const theme = St.ThemeContext.get_for_stage(global.stage);
  const getRadius = () => getOverviewWallpapers()[0].get_effects()[0].radius;
  const radius = getRadius();
  theme.scale_factor = 2;
  const scaled = getRadius();
  theme.scale_factor = 1;
  expect(Math.abs(scaled - 2 * radius) <= 1, `The blur grew from ${radius} to ${scaled}`);
  expect(getRadius() === radius, `The blur stayed at ${getRadius()}`);
  await waitForLayout();
}

/** Reads the glass of the bar and of the docks, close to what surrounds them. */
async function readGlass(callback) {
  const shapes = [Main.panel, ...getDocks().map(({ dash }) => dash._background)];
  const levels = [];
  for (const view of global.stage.peek_stage_views()) {
    const { pixel } = await readFrame(view, callback);
    for (const shape of shapes) {
      const extents = shape.get_transformed_extents();
      const { x } = extents.get_center();
      const { layout } = view;
      if (x >= layout.x && x < layout.x + layout.width)
        levels.push(pixel(x, extents.get_y() + 3)[1]);
    }
  }
  return levels;
}

const getGlasses = () =>
  [layoutManager.panelBox, ...getDocks().map(({ container }) => container)].map(findGlass);

/** Fails if a new copy would change what the glass shows. */
async function expectFreshGlass(situation) {
  const shown = await readGlass();
  const fresh = await readGlass(() => {
    for (const glass of getGlasses()) glass._request.invalidate();
  });
  const isFresh = shown.every((level, index) => Math.abs(level - fresh[index]) <= 1);
  expect(isFresh, `The glass shows ${shown} instead of ${fresh} ${situation}`);
}

async function refreshesTheGlassAboveIt() {
  await useVariant('dark');
  const captures = await countCaptures();
  const { length } = getGlasses();
  const { showAppsButton } = overview.dash;
  for (const [situation, callback] of Object.entries({
    'when it opens': () => overview.show(),
    'with the applications': () => (showAppsButton.checked = true),
    'with the windows again': () => (showAppsButton.checked = false),
    'on another workspace': () => showWorkspace(1),
    'with a search': () => overview.searchEntry.set_text('a'),
    'after the search': () => overview.searchEntry.set_text(''),
    'when it closes': () => overview.hide(),
  })) {
    captures.count = 0;
    await change(callback);
    const { alpha } = Main.panel.get_theme_node().get_background_color();
    expect(alpha === 0, `The top bar hides its glass ${situation}`);
    expect(
      captures.count > length,
      `${length} pieces of glass made only ${captures.count} copies ${situation}`,
    );
    await expectFreshGlass(situation);
  }
  showWorkspace(0);
}

/** The overview shows clones of the windows, which only their painting announces. */
async function followsTheWindowsUntilTheyRest() {
  const [first] = [await openWindow(LARGE), await openWindow(LARGE)];
  await change(() => overview.show());
  const captures = await countCaptures();
  await waitForTiming(500, 'negative check: a still overview needs no new copies');
  // The end of the animation may cause a few, but restless glass makes them in every frame.
  expect(captures.count < 10, `The glass made ${captures.count} copies of a still overview`);

  first.delete(global.get_current_time());
  await waitForTiming(1200, 'delay: the Shell rearranges the other windows after 750 ms');
  await expectFreshGlass('after a window closed');
  await change(() => overview.hide());
  await closeWindows();
}

/** Gives the desktop a plain color, and waits until the previous wallpaper fades away. */
async function setWallpaper(color) {
  const { _backgroundGroup: desktop, _bgManagers: managers } = layoutManager;
  const previous = managers.map(({ backgroundActor }) => backgroundActor);
  const settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.background' });
  settings.set_string('primary-color', color);
  await waitForFrame(
    () => !desktop.get_children().some((actor) => previous.includes(actor)),
    'the new wallpaper',
  );
}

export async function run() {
  await setWallpaper(`rgb(${WALLPAPER},${WALLPAPER},${WALLPAPER})`);
  await runGlassScenarios(
    [
      blursTheWallpaperBelowItsColor,
      coversEachMonitor,
      followsTheScaleOfTheTheme,
      refreshesTheGlassAboveIt,
      followsTheWindowsUntilTheyRest,
    ],
    { 'dock-show-in-overview': true, 'dock-show-on-all-monitors': true },
  );
}
