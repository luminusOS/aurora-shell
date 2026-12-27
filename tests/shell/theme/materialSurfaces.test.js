import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import { openPanel, waitForClipboardHistory } from '../support/clipboard.js';
import {
  countCaptures,
  findAllGlass,
  findGlass,
  followUntil,
  getDockShape,
  isGlass,
  runGlassScenarios,
  showBanner,
  showOsd,
} from '../support/material.js';
import {
  changeSettings,
  ensureOverviewHidden,
  expect,
  waitForFrame,
  waitForLayout,
} from '../support/testUtils.js';

const MODULE_KEY = 'module-shell-background-effects';

const { panelBox } = Main.layoutManager;
const { dateMenu, quickSettings } = Main.panel.statusArea;

async function coversTheTopBar() {
  await followUntil((glass) => glass._capture, 'the blur', panelBox, Main.panel);
  // Its height is what the windows leave free.
  expect(panelBox.height === Main.panel.height, 'The glass changed the size of the top bar');

  const { y } = panelBox;
  for (const place of [y + 5, y]) {
    panelBox.y = place;
    await followUntil(() => panelBox.y === place, 'the bar to move', panelBox, Main.panel);
  }
}

async function followsAnimatedMenus() {
  for (const { menu } of [dateMenu, quickSettings]) {
    const { _boxPointer: pointer, box } = menu;
    const isShown = (glass) => pointer.opacity === 255 && glass._capture;

    menu.open({ animate: true });
    await followUntil(isShown, 'the menu to open', pointer, box);
    expect(box.get_theme_node().get_background_color().alpha === 0, 'The menu hides its glass');

    menu.close({ animate: true });
    await followUntil(() => pointer.opacity < 128, 'the menu to fade', pointer, box);
    menu.open({ animate: true });
    await followUntil(isShown, 'the menu to open again', pointer, box);

    menu.close({ animate: true });
    await followUntil(() => !pointer.visible, 'the menu to close', pointer, box);
  }
}

async function comesAndGoesWithItsMenu() {
  const count = findAllGlass().length;
  const menu = new PopupMenu.PopupMenu(Main.panel, 0.5, St.Side.TOP);
  menu.addAction('Test', () => {});
  menu.actor.hide();
  Main.uiGroup.add_child(menu.actor);
  menu.open({ animate: false });
  await followUntil((glass) => glass._capture, 'the new menu', menu._boxPointer, menu.box);
  menu.destroy();
  expect(findAllGlass().length === count, 'The glass outlived its menu');
}

async function coversTheClipboardPanel() {
  const count = findAllGlass().length;
  await waitForClipboardHistory();
  const panel = await openPanel('A text');
  await followUntil((glass) => glass._capture, 'the clipboard panel', panel);
  panel.destroy();
  expect(findAllGlass().length === count, 'The glass outlived the clipboard panel');
}

async function followsBanners() {
  const bin = Main.messageTray._bannerBin;
  const { banner, source } = await showBanner();
  await followUntil((glass) => bin.y === 0 && glass._capture, 'the banner to appear', banner);
  const { height } = banner;
  Main.messageTray._expandBanner(false);
  await followUntil(() => banner.height > height, 'the banner to expand', banner);

  source.destroy();
  await waitForFrame(() => bin.get_n_children() === 0, 'the banner and its glass to go away');
}

async function followsOnScreenDisplays() {
  const osd = showOsd();
  await followUntil((glass) => osd.opacity === 255 && glass._capture, 'the display', osd._hbox);
  Main.osdWindowManager.hideAll();
  await followUntil(() => !osd.visible, 'the display to go away', osd._hbox);
}

/** Fails if a click or a drop anywhere would hit glass instead of a surface or a window. */
function expectNoObstruction(situation) {
  const { width, height } = global.stage;
  for (const mode of [Clutter.PickMode.REACTIVE, Clutter.PickMode.ALL]) {
    for (let x = 5; x < width; x += 10) {
      for (let y = 5; y < height; y += 10) {
        const hit = global.stage.get_actor_at_pos(mode, x, y);
        expect(!isGlass(hit), `The glass takes the input at ${x},${y} ${situation}`);
      }
    }
  }
}

async function leavesTheInputToTheShell() {
  const { banner, source } = await showBanner();
  const osd = showOsd();
  quickSettings.menu.open({ animate: false });
  await waitForFrame(
    () => findGlass(banner)?._capture && findGlass(osd._hbox)?._capture,
    'every surface',
  );
  expectNoObstruction('below the surfaces');
  quickSettings.menu.close({ animate: false });
  source.destroy();

  Main.overview.show();
  await waitForFrame(() => !Main.overview.animationInProgress, 'the overview');
  expectNoObstruction('in the overview');
  await ensureOverviewHidden();
}

async function showsTheWorkspaceThatIsBehindIt() {
  const { workspace_manager: manager } = global;
  const isSwitching = () => Main.wm._workspaceAnimation._switchData !== null;
  const captures = await countCaptures();
  Main.wm.actionMoveWorkspace(manager.get_workspace_by_index(1));
  let during = 0;
  await waitForFrame(() => {
    if (isSwitching()) during = captures.count;
    return !isSwitching();
  }, 'the workspace to change');
  await waitForLayout();
  expect(during > 5, `The blur followed the animation with only ${during} copies`);
  expect(captures.count > during, 'The blur still shows the animation');

  captures.count = 0;
  for (let frame = 0; frame < 5; frame++) await waitForLayout();
  expect(captures.count === 0, `The glass made ${captures.count} copies after the animation`);

  Main.wm.actionMoveWorkspace(manager.get_workspace_by_index(0));
  await waitForFrame(() => !isSwitching(), 'the first workspace');
}

/** The shapes of the surfaces that are always there, by the setting that gives them glass. */
function getShapes() {
  return {
    panel: Main.panel,
    dock: getDockShape().shape,
    menu: quickSettings.menu.box,
    notification: Main.osdWindowManager._osdWindows[0]._hbox,
  };
}

function expectGlass(expected, reason) {
  for (const [area, shape] of Object.entries(getShapes())) {
    const wanted = expected.includes(area);
    const isTransparent = shape.has_style_class_name('aurora-glass');
    expect(isTransparent === wanted, `${area} has ${wanted ? 'no ' : ''}glass ${reason}`);
  }
}

async function followsItsSettings() {
  const areas = Object.keys(getShapes());
  for (const area of areas) {
    const key = `shell-background-effects-${area}`;
    changeSettings({ [key]: false });
    const others = areas.filter((other) => other !== area);
    expectGlass(others, `without ${key}`);
    changeSettings({ [key]: true });
  }

  const glass = findGlass(panelBox);
  const { radius } = glass._look;
  changeSettings({ 'shell-background-effects-style': 'glassy' });
  expect(glass._look.radius < radius, 'The style did not change the glass');
  await waitForFrame(() => glass._capture?.image.radius < radius, 'the new blur');
  changeSettings({ 'shell-background-effects-style': 'frosty' });
  expectGlass(areas, 'with every setting on');
}

async function blursTheWindowsThatAsk() {
  const getRadius = () => global.compositor.get_background_blur_params()[0];
  const original = getRadius();
  const { radius } = findGlass(panelBox)._look;
  expect(Math.abs(original - radius) > 1, 'The glass has the radius of Mutter');
  changeSettings({ 'shell-background-effects-window': true });
  expect(Math.abs(getRadius() - radius) < 0.01, `The windows use ${getRadius()}`);
  changeSettings({ 'shell-background-effects-window': false });
  expect(getRadius() === original, `The windows still use ${getRadius()}`);
}

async function isOpaqueInHighContrast() {
  const accessibility = new Gio.Settings({ schema_id: 'org.gnome.desktop.a11y.interface' });
  const settings = St.Settings.get();
  accessibility.set_boolean('high-contrast', true);
  try {
    await waitForFrame(() => settings.high_contrast, 'the high contrast');
    await waitForLayout();
    expectGlass([], 'in high contrast');
    const { alpha } = Main.panel.get_theme_node().get_background_color();
    expect(alpha === 255, `The top bar is still translucent: ${alpha}`);
  } finally {
    accessibility.reset('high-contrast');
  }
  await waitForFrame(() => !settings.high_contrast, 'the normal contrast');
  expectGlass(Object.keys(getShapes()), 'after the high contrast');
}

async function savesPowerWithoutTheBlur() {
  const power = Gio.PowerProfileMonitor.dup_default();
  const glass = findGlass(panelBox);
  Object.defineProperty(power, 'power_saver_enabled', { value: true, configurable: true });
  try {
    changeSettings({ 'shell-background-effects-style': 'glassy' });
    power.notify('power-saver-enabled');
    await waitForLayout();
    expect(!glass._capture && !glass._request, 'The glass still copies the screen');
    expect(glass._look.tintOpacity >= 0.76, `The tint is too thin: ${glass._look.tintOpacity}`);
  } finally {
    delete power.power_saver_enabled;
    changeSettings({ 'shell-background-effects-style': 'frosty' });
    power.notify('power-saver-enabled');
  }
  await waitForFrame(() => glass._capture, 'the blur to return');
}

async function leavesNothingBehind() {
  let count = 0;
  for (let cycle = 0; cycle < 10; cycle++) {
    changeSettings({ [MODULE_KEY]: false });
    // The dock keeps its own, hidden.
    const left = findAllGlass();
    expect(left.length === 1 && !left[0].visible, `${left.length} pieces of glass are left`);
    expectGlass([], 'without the module');
    changeSettings({ [MODULE_KEY]: true });
    const { length } = findAllGlass();
    expect(!count || length === count, `${length} pieces of glass came back instead of ${count}`);
    count = length;
  }
  await waitForLayout();
}

export function run() {
  return runGlassScenarios([
    coversTheTopBar,
    followsAnimatedMenus,
    comesAndGoesWithItsMenu,
    coversTheClipboardPanel,
    followsBanners,
    followsOnScreenDisplays,
    leavesTheInputToTheShell,
    showsTheWorkspaceThatIsBehindIt,
    followsItsSettings,
    blursTheWindowsThatAsk,
    isOpaqueInHighContrast,
    savesPowerWithoutTheBlur,
    leavesNothingBehind,
  ]);
}
