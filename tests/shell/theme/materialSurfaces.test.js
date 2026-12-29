import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as AltTab from 'resource:///org/gnome/shell/ui/altTab.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import { openPanel, waitForClipboardHistory } from '../support/clipboard.js';
import {
  countCaptures,
  createDesktop,
  expectFreshGlass,
  findAllGlass,
  findGlass,
  followUntil,
  getDockShape,
  getOverviewWallpapers,
  isGlass,
  runGlassScenarios,
  showBanner,
  showOsd,
  waitForRest,
} from '../support/material.js';
import {
  changeSettings,
  ensureOverviewHidden,
  expect,
  getAuroraSettings,
  importAurora,
  waitForFrame,
  waitForLayout,
} from '../support/testUtils.js';
import { closeWindows, openWindow } from '../support/windows.js';

const MODULE_KEY = 'module-shell-background-effects';
const AREAS = ['panel', 'dock', 'menu', 'notification', 'overview'];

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

/** Creates a menu that opens below the middle of something in the top bar. */
function createMenu(source = Main.panel) {
  const menu = new PopupMenu.PopupMenu(source, 0.5, St.Side.TOP);
  menu.addAction('Test', () => {});
  menu.actor.hide();
  Main.uiGroup.add_child(menu.actor);
  return menu;
}

async function comesAndGoesWithItsMenu() {
  const count = findAllGlass().length;
  const menu = createMenu();
  menu.open({ animate: false });
  await followUntil((glass) => glass._capture, 'the new menu', menu._boxPointer, menu.box);
  menu.destroy();
  expect(findAllGlass().length === count, 'The glass outlived its menu');
}

/** Something else still fades away when a menu opens over it. */
async function forgetsTheMenuBehindIt() {
  const [menu, other] = [createMenu(quickSettings), createMenu(quickSettings)];
  const content = new St.Widget({ style: 'background-color: white; height: 200px;' });
  // The Shell wraps the Quick Settings in another actor.
  for (const previous of [other, quickSettings.menu]) {
    previous.box.insert_child_at_index(content, 0);
    previous.open({ animate: false });
    await waitForLayout();
    previous.close({ animate: true });
    menu.open({ animate: true });
    await followUntil(
      (glass) => !previous._boxPointer.visible && glass._capture,
      'the previous menu to close',
      menu.actor,
      menu.box,
    );
    await waitForLayout();
    await expectFreshGlass([{ target: menu.actor, shape: menu.box }], 'after another menu');
    menu.close({ animate: false });
    previous.box.remove_child(content);
  }
  for (const each of [menu, other]) each.destroy();
}

/** The Shell shows it below the menu, whichever of them comes first. */
async function followsTheBannerBehindIt() {
  changeSettings({ 'shell-background-effects-notification': false });
  const desktop = createDesktop('white');
  const menu = createMenu();
  const surface = { target: menu.actor, shape: menu.box };
  try {
    for (const comesFirst of [true, false]) {
      if (!comesFirst) menu.open({ animate: false });
      const { source } = await showBanner();
      await waitForFrame(() => Main.messageTray._bannerBin.y === 0, 'the banner to appear');
      menu.open({ animate: false });
      await waitForLayout();
      await expectFreshGlass([surface], 'over a banner');
      source.destroy();
      await waitForFrame(() => !Main.messageTray.visible, 'the banner to go away');
      await waitForLayout();
      await expectFreshGlass([surface], 'after a banner');
      menu.close({ animate: false });
    }
  } finally {
    menu.destroy();
    desktop.destroy();
  }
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

function openAltTab() {
  const popup = new AltTab.AppSwitcherPopup();
  // Nobody holds Alt, so it would close soon.
  popup._resetNoModsTimeout = () => {};
  popup.show(false, 'switch-applications', 0);
  return popup;
}

async function followsAltTab() {
  const count = findAllGlass().length;
  await openWindow();
  await openWindow();
  const popup = openAltTab();
  const { _switcherList: applications } = popup;
  await followUntil(
    (glass) => {
      if (popup.opacity > 0) expect(glass._capture, 'Alt+Tab appeared without its blur');
      return popup.opacity === 255;
    },
    'Alt+Tab to open',
    applications,
  );
  const theme = applications.get_theme_node();
  expect(theme.get_background_color().alpha === 0, 'Alt+Tab hides its glass');
  expect(theme.get_box_shadow() === null, 'The shadow of Alt+Tab stains its glass');

  popup._select(0, 0);
  const { _thumbnails: previous } = popup;
  await followUntil(
    (glass) => previous.opacity === 255 && glass._capture,
    'the windows of the application',
    previous,
  );

  popup._destroyThumbnails();
  popup._createThumbnails();
  const { _thumbnails: windows } = popup;
  await followUntil(() => windows.opacity === 255, 'its windows again', windows);
  await waitForLayout();
  await expectFreshGlass([{ target: windows, shape: windows }], 'after other windows');

  popup.fadeAndDestroy();
  await waitForFrame(() => findAllGlass().length === count, 'Alt+Tab and its glass to go away');
  await closeWindows();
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

  await waitForRest('after the animation');

  Main.wm.actionMoveWorkspace(manager.get_workspace_by_index(0));
  await waitForFrame(() => !isSwitching(), 'the first workspace');
}

/** Such a gesture shows clones of the windows, which only their painting announces. */
async function followsTheWindowsOfAHeldSwipe() {
  const { _workspaceAnimation: animation } = Main.wm;
  const { primaryIndex } = Main.layoutManager;
  const window = await openWindow({ width: 900, height: 640 });
  window.move_frame(false, 200, Main.panel.height);
  const { width, height } = window.get_compositor_private();
  const content = new Clutter.Actor({ width, height });
  window.get_compositor_private().add_child(content);
  window.change_workspace_by_index(1, false);

  const tracker = { confirmSwipe() {} };
  animation._switchWorkspaceBegin(tracker, primaryIndex);
  animation._switchWorkspaceUpdate(tracker, 1);
  const surfaces = [{ target: panelBox, shape: Main.panel }, getDockShape()];
  for (const level of [255, 0]) {
    content.background_color = new Cogl.Color({
      red: level,
      green: level,
      blue: level,
      alpha: 255,
    });
    await expectFreshGlass(surfaces, `over a window with the level ${level}`);
  }
  animation._switchWorkspaceEnd(tracker, 0, 0);
  await waitForFrame(() => !animation._switchData, 'the end of the gesture');
  await closeWindows();
}

/** The areas whose surfaces have glass, among those that are always there. */
function getGlassyAreas() {
  const shapes = {
    panel: Main.panel,
    dock: getDockShape().shape,
    menu: quickSettings.menu.box,
    notification: Main.osdWindowManager._osdWindows[0]._hbox,
  };
  const isGlassy = (area) => shapes[area].has_style_class_name('aurora-glass');
  const areas = Object.keys(shapes).filter(isGlassy);
  return getOverviewWallpapers().length > 0 ? [...areas, 'overview'] : areas;
}

function expectGlass(expected, reason) {
  const areas = getGlassyAreas().join(', ');
  expect(areas === expected.join(', '), `Glass is only in these areas ${reason}: ${areas}`);
}

async function followsItsSettings() {
  const glass = await waitForFrame(() => findGlass(panelBox), 'the glass of the top bar');
  for (const area of AREAS) {
    const key = `shell-background-effects-${area}`;
    await waitForFrame(() => glass._capture, 'the blur of the top bar');
    changeSettings({ [key]: false });
    const others = AREAS.filter((other) => other !== area);
    expectGlass(others, `without ${key}`);
    expect(glass._capture || area === 'panel', `Without ${key}, the top bar started again`);
    changeSettings({ [key]: true });
  }

  const { radius } = glass._look;
  changeSettings({ 'shell-background-effects-style': 'glassy' });
  expect(glass._look.radius < radius, 'The style did not change the glass');
  await waitForFrame(() => glass._capture?.image.radius < radius, 'the new blur');
  changeSettings({ 'shell-background-effects-style': 'frosty' });
  expectGlass(AREAS, 'with every setting on');
}

/** Turning the module on should not change more than that. */
async function startsWithTheTopBarAndTheDock() {
  const settings = getAuroraSettings();
  for (const area of AREAS) settings.reset(`shell-background-effects-${area}`);
  expectGlass(['panel', 'dock'], 'by default');
}

async function blursTheWindowsThatAsk() {
  const getRadius = () => global.compositor.get_background_blur_params()[0];
  const original = getRadius();
  const { radius } = findGlass(panelBox)._look;
  expect(original > 0, 'The windows have no blur');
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
  expectGlass(AREAS, 'after the high contrast');
}

/** The Shell shows a clone of everything instead, which nothing can copy. */
async function isOpaqueInTheZoom() {
  const applications = new Gio.Settings({ schema_id: 'org.gnome.desktop.a11y.applications' });
  applications.set_boolean('screen-magnifier-enabled', true);
  try {
    await waitForFrame(() => Main.uiGroup.opacity === 0, 'the zoom');
    expectGlass([], 'in the zoom');
  } finally {
    applications.reset('screen-magnifier-enabled');
  }
  await waitForFrame(() => Main.uiGroup.opacity === 255, 'the end of the zoom');
  expectGlass(AREAS, 'after the zoom');
}

async function savesPowerWithoutTheBlur() {
  const power = Gio.PowerProfileMonitor.dup_default();
  const glass = findGlass(panelBox);
  const menuGlass = findGlass(dateMenu.menu._boxPointer);
  Object.defineProperty(power, 'power_saver_enabled', { value: true, configurable: true });
  try {
    changeSettings({ 'shell-background-effects-style': 'glassy' });
    power.notify('power-saver-enabled');
    await waitForLayout();
    expect(!glass._capture && !glass._request, 'The glass still copies the screen');
    const tints = [glass, menuGlass].map(({ _look: look }) => look.tintOpacity);
    expect(`${tints}` === '0.76,0.95', `The bar and the menus have these tints: ${tints}`);
  } finally {
    delete power.power_saver_enabled;
    changeSettings({ 'shell-background-effects-style': 'frosty' });
    power.notify('power-saver-enabled');
  }
  await waitForFrame(() => glass._capture, 'the blur to return');
}

/** What would grow each time that the module forgets something other than its glass. */
function countReferences(popup, { _all: requests }) {
  const { overviewGroup, _bgManagers: wallpapers } = Main.layoutManager;
  const { controls } = Main.overview._overview;
  const handlers = [
    [popup, 'child-added'],
    [Main.uiGroup, 'child-added'],
    [Main.messageTray._bannerBin, 'child-added'],
    [controls._stateAdjustment, 'notify'],
  ].map(([object, signalId]) => {
    const count = GObject.signal_handlers_block_matched(object, { signalId });
    GObject.signal_handlers_unblock_matched(object, { signalId });
    return count;
  });
  return [
    `${wallpapers[0]._backgroundSource._useCount} users of the wallpaper`,
    `${overviewGroup.get_n_children()} children of the overview`,
    `${handlers} handlers`,
    `${requests.size} requests`,
  ].join(', ');
}

async function leavesNothingBehind() {
  const { MaterialCaptureRequest } = await importAurora(
    'theme/material/materialCaptureRequest.internal.js',
  );
  await openWindow();
  const popup = openAltTab();
  let count = 0;
  let references = '';
  for (let cycle = 0; cycle < 10; cycle++) {
    changeSettings({ [MODULE_KEY]: false });
    // The dock keeps its own, hidden.
    const left = findAllGlass();
    expect(left.length === 1 && !left[0].visible, `${left.length} pieces of glass are left`);
    expectGlass([], 'without the module');
    const previous = references;
    references = countReferences(popup, MaterialCaptureRequest);
    expect(!previous || references === previous, `There are ${references}, not ${previous}`);
    changeSettings({ [MODULE_KEY]: true });
    const { length } = findAllGlass();
    expect(!count || length === count, `${length} pieces of glass came back instead of ${count}`);
    count = length;
  }
  popup.destroy();
  await closeWindows();
}

export function run() {
  return runGlassScenarios([
    coversTheTopBar,
    followsAnimatedMenus,
    comesAndGoesWithItsMenu,
    forgetsTheMenuBehindIt,
    followsTheBannerBehindIt,
    coversTheClipboardPanel,
    followsBanners,
    followsOnScreenDisplays,
    followsAltTab,
    leavesTheInputToTheShell,
    showsTheWorkspaceThatIsBehindIt,
    followsTheWindowsOfAHeldSwipe,
    followsItsSettings,
    startsWithTheTopBarAndTheDock,
    blursTheWindowsThatAsk,
    isOpaqueInHighContrast,
    isOpaqueInTheZoom,
    savesPowerWithoutTheBlur,
    leavesNothingBehind,
  ]);
}
