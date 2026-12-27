/* eslint camelcase: ["error", { properties: "never", allow: ["^script_"] }] */

import Meta from 'gi://Meta';
import * as AltTab from 'resource:///org/gnome/shell/ui/altTab.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';
import { openClientWindow, X11_APP_ID } from '../support/testClient.js';
import {
  ensureOverviewHidden,
  EXTENSION_UUID,
  getAuroraSettings,
  waitForExtension,
  waitForModuleState,
} from '../support/testUtils.js';

const MODULE_SETTING = 'module-xwayland-indicator';
const MODULE_KEY = 'xwayland-indicator';

function countBadges(actor) {
  const isBadge =
    actor.has_style_class_name && actor.has_style_class_name('xwayland-indicator-badge');
  return actor.get_children().reduce((total, child) => total + countBadges(child), isBadge ? 1 : 0);
}

function assertBadges(Popup, getWindows, expected) {
  const popup = new Popup();
  const { _items: items, icons } = popup._switcherList;
  const windows = getWindows(popup._switcherList);
  try {
    if (items.length !== 2 || windows.length !== 2)
      throw new Error(`${Popup.name} lists ${items.length} items instead of 2`);

    for (const [index, item] of items.entries()) {
      const isX11 = windows[index].get_client_type() === Meta.WindowClientType.X11;
      const badges = countBadges(item);
      if (badges !== (isX11 ? expected : 0))
        throw new Error(`${Popup.name} shows ${badges} badges for an item with X11=${isX11}`);
      if (!item.contains(icons[index])) throw new Error(`${Popup.name} lost the icon of an item`);
    }
  } finally {
    popup.destroy();
  }
}

function assertPopups(expected) {
  assertBadges(
    AltTab.AppSwitcherPopup,
    (list) => list.icons.map((icon) => icon.app.get_windows()[0]),
    expected,
  );
  assertBadges(AltTab.WindowSwitcherPopup, (list) => list.windows, expected);
}

export var METRICS = {};

export function init() {
  Scripting.defineScriptEvent(
    'xwaylandMarked',
    'Only the X11 window has a badge in both switchers',
  );
  Scripting.defineScriptEvent('lifecycleOk', 'The badges follow the state of the module');
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  await ensureOverviewHidden();
  const settings = getAuroraSettings();
  settings.set_boolean(MODULE_SETTING, true);
  await waitForModuleState(settings, MODULE_SETTING, MODULE_KEY, true);

  const wayland = await openClientWindow({ appId: 'org.example.Alpha', title: 'Alpha' });
  const x11 = await openClientWindow({ appId: X11_APP_ID, title: 'Beta', backend: 'x11' });
  assertPopups(1);
  Scripting.scriptEvent('xwaylandMarked');

  settings.set_boolean(MODULE_SETTING, false);
  await waitForModuleState(settings, MODULE_SETTING, MODULE_KEY, false);
  assertPopups(0);

  settings.set_boolean(MODULE_SETTING, true);
  await waitForModuleState(settings, MODULE_SETTING, MODULE_KEY, true);
  assertPopups(1);

  await x11.close();
  await wayland.close();
  Scripting.scriptEvent('lifecycleOk');
}

let _xwaylandMarked = false;
let _lifecycleOk = false;

export function script_xwaylandMarked() {
  _xwaylandMarked = true;
}

export function script_lifecycleOk() {
  _lifecycleOk = true;
}

export function finish() {
  if (!_xwaylandMarked) throw new Error('The switchers did not mark the X11 window');
  if (!_lifecycleOk) throw new Error('The badges did not follow the state of the module');
}
