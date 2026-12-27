import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { createInput } from './input.js';
import {
  changeSettings,
  ensureOverviewHidden,
  expect,
  EXTENSION_UUID,
  getAuroraModule,
  runScenarios,
  waitForExtension,
  waitForFrame,
  waitForLayout,
} from './testUtils.js';
import { closeWindows } from './windows.js';

export const FAVORITE = 'org.gnome.Settings.desktop';
/** An application that comes with the Shell, for windows that the test opens. */
export const APPLICATION = 'org.gnome.Shell.Extensions.desktop';
export const AWAY = [200, 200];

const PLAIN_DOCK = {
  'dock-always-show': false,
  'dock-intellihide': false,
  'dock-show-in-overview': true,
  'dock-show-on-all-monitors': false,
  'dock-position': 'bottom',
  'dock-icon-size': 64,
  'dock-show-trash': false,
  'dock-show-external-storage': false,
  'dock-window-previews': false,
};

export const getDocks = () =>
  getAuroraModule('dock').docks.sort((first, second) => first.monitorIndex - second.monitorIndex);

export const getDock = (monitorIndex = Main.layoutManager.primaryIndex) =>
  getDocks().find((dock) => dock.monitorIndex === monitorIndex);

/** Replaces the docks by others with these settings and with an application. */
export async function createDock(settings = {}) {
  changeSettings({ 'module-dock': false, ...PLAIN_DOCK, ...settings });
  changeSettings({ 'module-dock': true });
  await waitForLayout();
  return getDock();
}

/** Runs each scenario on an empty desktop, with a virtual pointer and keyboard. */
export async function runDockScenarios(scenarios) {
  await waitForExtension(EXTENSION_UUID);
  const interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
  // The pointer starts in the hot corner, so the first motion would open the overview.
  interfaceSettings.set_boolean('enable-hot-corners', false);
  // Almost all applications of a test system want no icon, and the Shell would respect that.
  AppFavorites.getAppFavorites()._parentalControlsManager.shouldShowApp = () => true;
  global.settings.set_strv('favorite-apps', [FAVORITE]);
  await ensureOverviewHidden();
  const input = createInput();
  await runScenarios(scenarios, async (scenario) => {
    await input.moveTo(AWAY);
    try {
      await scenario(input);
    } finally {
      await ensureOverviewHidden();
      await closeWindows();
      changeSettings({ 'module-dock': false });
    }
  });
}

/** Whether the user sees the dock at its place, and not on its way there. */
export function isShown({ container, dash }) {
  return (
    container.mapped &&
    dash.mapped &&
    dash.opacity === 255 &&
    dash.scale_x === 1 &&
    dash.translation_x === 0 &&
    dash.translation_y === 0
  );
}

export function isHidden({ dash }) {
  return !dash.mapped;
}

function describe({ container, dash }) {
  return (
    `mapped ${container.mapped}/${dash.mapped}, opacity ${dash.opacity}, scale ${dash.scale_x}, ` +
    `moved by ${dash.translation_x},${dash.translation_y}`
  );
}

export function waitUntilShown(dock, description) {
  return waitForFrame(() => isShown(dock), `${description} to show the dock`).catch((error) => {
    throw new Error(`${error.message}: ${describe(dock)}`);
  });
}

export function waitUntilHidden(dock, description) {
  return waitForFrame(() => isHidden(dock), `${description} to hide the dock`).catch((error) => {
    throw new Error(`${error.message}: ${describe(dock)}`);
  });
}

/** Lists applications other than the favorite. */
export function listApplications(count) {
  const ids = Shell.AppSystem.get_default()
    .get_installed()
    .map((info) => info.get_id())
    .filter((id) => id !== FAVORITE);
  expect(ids.length >= count, `There are ${ids.length} applications instead of ${count}`);
  return ids.slice(0, count);
}

/** Drags something of an application, which the Shell only hears about. */
export function dragFromApplication() {
  const dnd = global.backend.get_dnd();
  dnd.emit('dnd-enter');
  return {
    moveTo: ([x, y]) => dnd.emit('dnd-position-change', x, y),
    end: () => dnd.emit('dnd-leave'),
  };
}

/** The middle of the edge where the pointer asks for the dock. */
export function getEdge({ hotArea }) {
  return [hotArea.x + Math.floor(hotArea.width / 2), hotArea.y + Math.floor(hotArea.height / 2)];
}

export function getAppIcon({ dash }, id = FAVORITE) {
  return dash._box
    .get_children()
    .map(({ child }) => child)
    .find((child) => child?.app?.get_id() === id);
}

/** Waits until the icons have come in or gone away, which they do by growing and shrinking. */
export function waitForIcons({ dash }) {
  return waitForFrame(
    () => dash._box.get_children().every((item) => !item.animatingOut && item.scale_x === 1),
    'the icons to settle',
  );
}
