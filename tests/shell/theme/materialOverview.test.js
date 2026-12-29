import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { State } from 'resource:///org/gnome/shell/ui/messageTray.js';

import { setMonitorScales } from '../support/displayConfig.js';
import { FAVORITE, getDocks } from '../support/dock.js';
import {
  countCaptures,
  expectFreshGlass,
  getOverviewWallpapers,
  runGlassScenarios,
  showBanner,
  waitForRest,
} from '../support/material.js';
import {
  changeSettings,
  expect,
  waitForFrame,
  waitForLayout,
  waitForTiming,
} from '../support/testUtils.js';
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
  const { _stateAdjustment: state, _workspaceAdjustment: workspace, _searchController } = controls;
  await waitForFrame(
    () =>
      !state.get_transition('value') &&
      !workspace.get_transition('value') &&
      ![_searchController, ...layoutManager.overviewGroup].some(
        (actor) => actor.get_transition('opacity') || actor.get_transition('background-color'),
      ),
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

async function strengthensFainterTexts() {
  const result = new St.Widget({ style_class: 'list-search-result' });
  const description = new St.Widget({ style_class: 'list-search-result-description' });
  result.add_child(description);
  layoutManager.overviewGroup.add_child(result);
  for (const variant of ['dark', 'light']) {
    await useVariant(variant);
    const [blurred, plain] = [true, false].map((isBlurred) => {
      changeSettings({ 'shell-background-effects-overview': isBlurred });
      const overviewColor = layoutManager.overviewGroup.get_theme_node().get_background_color();
      const { green, alpha } = description.get_theme_node().get_foreground_color();
      return Math.round((Math.abs(green - overviewColor.green) * alpha) / 255);
    });
    expect(
      blurred > plain + 20,
      `${variant}: ${blurred} levels from the overview with the blur, and ${plain} without`,
    );
  }
  result.destroy();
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

/** The bar and the docks, which stay above the overview. */
const getSurfaces = () => [
  { target: layoutManager.panelBox, shape: Main.panel },
  ...getDocks().map(({ container, dash }) => ({ target: container, shape: dash._background })),
];

/** Puts an application in the only folder of the grid. */
function createFolder() {
  const schema = 'org.gnome.desktop.app-folders';
  const path = '/org/gnome/desktop/app-folders/folders/test/';
  Gio.Settings.new_with_path(`${schema}.folder`, path).set_strv('apps', [FAVORITE]);
  new Gio.Settings({ schema_id: schema }).set_strv('folder-children', ['test']);
}

const getFolder = () => controls.appDisplay._folderIcons[0];

async function refreshesTheGlassAboveIt() {
  await useVariant('dark');
  const captures = await countCaptures();
  const surfaces = getSurfaces();
  const { length } = surfaces;
  const { showAppsButton } = overview.dash;
  createFolder();
  for (const [situation, callback] of Object.entries({
    'when it opens': () => overview.show(),
    'with the applications': () => (showAppsButton.checked = true),
    'with a folder': () => getFolder().open(),
    'after the folder': () => getFolder()._dialog.popdown(),
    'with the windows again': () => (showAppsButton.checked = false),
    'on another workspace': () => showWorkspace(1),
    'with a search': () => overview.searchEntry.set_text('a'),
    'after the search': () => overview.searchEntry.set_text(''),
    'when it closes': () => overview.hide(),
  })) {
    captures.count = 0;
    await change(callback);
    const { alpha } = Main.panel.get_theme_node().get_background_color();
    expect(alpha <= 1, `The top bar hides its glass ${situation}`);
    expect(
      captures.count > length,
      `${length} pieces of glass made only ${captures.count} copies ${situation}`,
    );
    await expectFreshGlass(surfaces, situation);
  }
  showWorkspace(0);
}

/** Without windows, the glass has only the overview itself behind it. */
async function followsTheColorsOfTheOverview() {
  await useVariant('dark');
  await change(() => overview.show());
  for (const variant of ['light', 'dark']) {
    await useVariant(variant);
    await waitForTiming(1500, 'animation: the wallpaper of the other variant fades away');
    await expectFreshGlass(getSurfaces(), `with the ${variant} colors`);
  }
  await change(() => overview.hide());
}

/** The overview shows clones of the windows, which only their painting announces. */
async function followsTheWindowsUntilTheyRest() {
  const [first] = [await openWindow(LARGE), await openWindow(LARGE)];
  await change(() => overview.show());
  await waitForRest('above windows');

  first.delete(global.get_current_time());
  await waitForTiming(1200, 'delay: the Shell rearranges the other windows after 750 ms');
  await expectFreshGlass(getSurfaces(), 'after a window closed');
  await change(() => overview.hide());
  await closeWindows();
}

/** Each copy of a notification repaints a part of the top bar, and the other way round. */
async function restsAfterAChangeBehindANotification() {
  const spot = new Clutter.Actor({ x: 640, y: 180, width: 20, height: 20 });
  const parent = new Clutter.Actor();
  parent.add_child(spot);
  layoutManager.overviewGroup.add_child(parent);
  await change(() => overview.show());
  const { source } = await showBanner();
  const isShown = () => Main.messageTray._notificationState === State.SHOWN;
  await waitForFrame(isShown, 'the notification');
  await waitForRest('with a notification');

  spot.background_color = new Cogl.Color({ red: 255, alpha: 255 });
  await waitForRest('after a change behind the notification');
  expect(isShown(), 'The Shell only rested once the notification was gone');
  source.destroy();
  parent.destroy();
  await change(() => overview.hide());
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
      strengthensFainterTexts,
      coversEachMonitor,
      followsTheScaleOfTheTheme,
      refreshesTheGlassAboveIt,
      followsTheColorsOfTheOverview,
      followsTheWindowsUntilTheyRest,
      restsAfterAChangeBehindANotification,
    ],
    { 'dock-show-in-overview': true, 'dock-show-on-all-monitors': true },
  );
}
