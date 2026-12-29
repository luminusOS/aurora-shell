import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import { getDock } from './dock.js';
import {
  changeSettings,
  ensureOverviewHidden,
  expect,
  EXTENSION_UUID,
  importAurora,
  runScenarios,
  waitForExtension,
  waitForFrame,
  waitForLayout,
} from './testUtils.js';
import { readFrame, readView } from './viewPixels.js';

const GLASS_EVERYWHERE = {
  'module-theme-changer': false,
  'module-auto-theme-switcher': false,
  'module-shell-background-effects': true,
  'shell-background-effects-style': 'frosty',
  'shell-background-effects-panel': true,
  'shell-background-effects-dock': true,
  'shell-background-effects-menu': true,
  'shell-background-effects-notification': true,
  'shell-background-effects-switcher': true,
  'shell-background-effects-overview': true,
  'dock-always-show': true,
};

/** Runs each scenario on the desktop, with glass on every surface and other settings. */
export async function runGlassScenarios(scenarios, settings = {}) {
  await waitForExtension(EXTENSION_UUID);
  const interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
  interfaceSettings.set_boolean('enable-hot-corners', false);
  await runScenarios(scenarios, async (scenario) => {
    await ensureOverviewHidden();
    changeSettings({ ...GLASS_EVERYWHERE, ...settings });
    await waitForLayout();
    await scenario();
  });
}

/** Covers the wallpaper, which the test Shell cannot load, with something known. */
export function createDesktop(color) {
  const desktop = new St.Widget({ style: `background-color: ${color};` });
  desktop.set_size(global.stage.width, global.stage.height);
  Main.layoutManager._backgroundGroup.add_child(desktop);
  return desktop;
}

/** Returns a function that puts glass behind any widget, with the code that ships. */
export async function loadGlass() {
  const { MaterialBackdrop } = await importAurora('theme/material/materialBackdrop.js');
  const { createGlassPipelines } = await importAurora(
    'theme/material/materialBackdropPaint.internal.js',
  );
  const pipelines = createGlassPipelines(global.stage.context.get_backend().get_cogl_context());
  return (target, shape = target) => new MaterialBackdrop(pipelines, target, shape);
}

/** The blurred wallpapers behind the overview, one for each monitor. */
export function getOverviewWallpapers() {
  const [first] = Main.layoutManager.overviewGroup.get_children();
  return first.name === 'aurora-overview-blur' ? first.get_children() : [];
}

/** Counts the copies of the screen that every glass makes. */
export async function countCaptures() {
  const { BlurredCopy } = await importAurora('theme/material/materialBackdropPaint.internal.js');
  const { update } = BlurredCopy.prototype;
  const captures = { count: 0 };
  BlurredCopy.prototype.update = function (...args) {
    captures.count++;
    return update.apply(this, args);
  };
  return captures;
}

/** Shows a notification until its source is destroyed. */
export async function showBanner() {
  const source = new MessageTray.Source({ title: 'Test', iconName: 'dialog-information' });
  Main.messageTray.add(source);
  const notification = new MessageTray.Notification({
    source,
    title: 'Title',
    body: 'A text that takes more than one line once the banner expands. '.repeat(5),
  });
  source.addNotification(notification);
  const banner = await waitForFrame(() => Main.messageTray._banner, 'the banner');
  return { banner, source };
}

/** Shows the volume on the primary monitor for a moment. */
export function showOsd() {
  const { primaryIndex } = Main.layoutManager;
  const icon = new Gio.ThemedIcon({ name: 'audio-volume-medium-symbolic' });
  Main.osdWindowManager.showOne(primaryIndex, icon, 'Test', 0.5, 1);
  return Main.osdWindowManager._osdWindows[primaryIndex];
}

export function isGlass(actor) {
  return actor?.name === 'aurora-material-backdrop';
}

/** The glass of an actor, which is right below it, or null. */
export function findGlass(target) {
  const sibling = target.get_previous_sibling();
  return isGlass(sibling) ? sibling : null;
}

export function findAllGlass(root = global.stage) {
  const children = root.get_children();
  return [...children.filter(isGlass), ...children.flatMap((child) => findAllGlass(child))];
}

/** Reads many points of the shapes that a monitor shows. */
function readShapes({ layout }, shapes, pixel) {
  return shapes.flatMap((shape) => {
    const extents = shape.get_transformed_extents();
    const [x, y] = [extents.get_x(), extents.get_y()];
    const [width, height] = [extents.get_width(), extents.get_height()];
    if (x < layout.x || x >= layout.x + layout.width) return [];
    return [0.1, 0.3, 0.5, 0.7, 0.9].flatMap((column) =>
      [0.1, 0.5, 0.9].map((row) => pixel(x + column * width, y + row * height)[1]),
    );
  });
}

/** Waits for a few frames in which nothing is painted, which restless glass would prevent. */
export async function waitForRest(situation) {
  let quietFrames = 0;
  const id = global.stage.connect('paint-view', () => (quietFrames = -1));
  try {
    await waitForFrame(() => ++quietFrames >= 10, `the Shell to rest ${situation}`);
  } finally {
    global.stage.disconnect(id);
  }
}

/** Fails if a new copy would change what the glass of these surfaces shows once the Shell rests. */
export async function expectFreshGlass(surfaces, situation) {
  await waitForRest(situation);
  const shapes = surfaces.map(({ shape }) => shape);
  for (const view of global.stage.peek_stage_views()) {
    const shown = readShapes(view, shapes, await readView(view));
    const { pixel } = await readFrame(view, () => {
      for (const { target } of surfaces) findGlass(target)._request.invalidate();
    });
    const fresh = readShapes(view, shapes, pixel);
    const isFresh = shown.every((level, index) => Math.abs(level - fresh[index]) <= 1);
    expect(isFresh, `The glass shows ${shown} instead of ${fresh} ${situation}`);
  }
}

/** The background of the dock of a monitor, and the actor that its glass is below. */
export function getDockShape(monitorIndex) {
  const { container, dash, visibility } = getDock(monitorIndex);
  return { target: container, shape: dash._background, dash, visibility };
}

function getExtents(actor) {
  const extents = actor.get_transformed_extents();
  return [extents.get_x(), extents.get_y(), extents.get_width(), extents.get_height()];
}

/** Waits for a condition, while the glass covers just its shape in every frame that shows it. */
export async function followUntil(evaluate, description, target, shape = target) {
  await waitForLayout();
  return waitForFrame(() => {
    const glass = findGlass(target);
    if (!shape.mapped) {
      expect(!glass?.mapped, `The glass stays alone while waiting for ${description}`);
      const isEmpty = !glass || (!glass._capture && !glass._pipelines.image.get_layer_texture(0));
      expect(isEmpty, 'The hidden glass keeps its textures');
      return evaluate(null);
    }
    expect(glass?.mapped, `There is no glass while waiting for ${description}`);
    const [shown, expected] = [getExtents(glass), getExtents(shape)];
    expect(
      shown.every((value, index) => Math.abs(value - expected[index]) < 0.1),
      `Waiting for ${description}, the glass is at ${shown} instead of ${expected}`,
    );
    return evaluate(glass);
  }, description);
}
