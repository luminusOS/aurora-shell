import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { createInput } from './input.js';
import {
  ensureOverviewHidden,
  EXTENSION_UUID,
  getAuroraSettings,
  runScenarios,
  waitForCondition,
  waitForExtension,
  waitForModuleState,
} from './testUtils.js';
import { exitAllClients, TrayClient } from './trayClient.js';

const MODULE_KEY = 'module-tray-icons';

export function getTray() {
  return Main.panel.statusArea['aurora-tray-icons'];
}

export async function setTrayEnabled(enabled) {
  const settings = getAuroraSettings();
  settings.set_boolean(MODULE_KEY, enabled);
  await waitForModuleState(settings, MODULE_KEY, 'tray-icons', enabled);
}

/** Starts an application and returns it with the icon that the tray gives it, the newest one. */
export async function addApplication(properties = {}, service = undefined) {
  const client = new TrayClient({ IconName: 'face-smile-symbolic', ...properties });
  await client.register(service);
  const tray = getTray();
  const icon = await waitForCondition({
    evaluate: () => tray._icons.get(`${client.busName}/StatusNotifierItem`),
    signals: [[tray._row, 'child-added']],
    description: `the icon of ${client.busName}`,
  });
  return { client, icon };
}

export async function addApplications(count, properties = {}) {
  const applications = [];
  while (applications.length < count) applications.push(await addApplication(properties));
  return applications;
}

export function waitForEmptyTray() {
  const tray = getTray();
  return waitForCondition({
    evaluate: () => !tray.visible,
    signals: [[tray, 'notify::visible']],
    description: 'the tray to lose all of its icons',
  });
}

/** Runs each scenario on a new tray with the default options, giving it a pointer and keyboard. */
export async function runTrayScenarios(scenarios) {
  await waitForExtension(EXTENSION_UUID);
  await ensureOverviewHidden();

  // The pointer starts in the hot corner, so the first motion would open the overview.
  const interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
  interfaceSettings.set_boolean('enable-hot-corners', false);
  const input = createInput();
  const settings = getAuroraSettings();
  const options = settings.settings_schema.list_keys().filter((key) => key.startsWith('tray-'));

  await runScenarios(scenarios, async (scenario) => {
    for (const key of options) settings.reset(key);
    await setTrayEnabled(false);
    await setTrayEnabled(true);
    await input.moveTo([200, 200]);
    try {
      await scenario(input, settings);
    } finally {
      exitAllClients();
    }
    if (getTray()) await waitForEmptyTray();
  });
}
