import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
  EXTENSION_UUID,
  expect,
  getAuroraSettings,
  runScenarios,
  waitForExtension,
  waitForFrame,
  waitForModuleState,
} from '../support/testUtils.js';

const MODULE_KEY = 'module-theme-changer';

const settings = getAuroraSettings();
const interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
const { screenTransition } = Main.layoutManager;
let toggle = null;
let schemes = [];

async function setScheme(scheme) {
  interfaceSettings.set_string('color-scheme', scheme);
  await waitForFrame(() => toggle.checked === (scheme === 'prefer-dark'), 'the toggle to follow');
  schemes = [];
}

async function setEnabled(enabled) {
  settings.set_boolean(MODULE_KEY, enabled);
  await waitForModuleState(settings, MODULE_KEY, 'theme-changer', enabled);
}

async function turnsTheDefaultIntoLight() {
  interfaceSettings.set_string('color-scheme', 'default');
  await waitForFrame(() => schemes.includes('prefer-light'), 'the default scheme to become light');
}

async function changesOnceForEachClick() {
  await setScheme('prefer-dark');
  toggle.emit('clicked', 0);
  expect(screenTransition.visible, 'The screen does not fade to the light style');
  await waitForFrame(() => !toggle.checked, 'the dark style to be off');
  toggle.emit('clicked', 0);
  await waitForFrame(() => toggle.checked, 'the dark style to be on');
  expect(schemes.join() === 'prefer-light,prefer-dark', `Two clicks set ${schemes}`);
}

async function leavesTheToggleAsItWas() {
  await setScheme('prefer-dark');
  await setEnabled(false);
  toggle.emit('clicked', 0);
  await waitForFrame(() => !toggle.checked, 'the dark style to be off');
  expect(schemes.join() === 'default', `Without the module, a click sets ${schemes}`);
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  toggle = await waitForFrame(
    () => Main.panel.statusArea.quickSettings._darkMode?.quickSettingsItems[0],
    'the Dark Style toggle of the Shell',
  );
  const scheme = interfaceSettings.get_string('color-scheme');
  const changedId = interfaceSettings.connect('changed::color-scheme', () =>
    schemes.push(interfaceSettings.get_string('color-scheme')),
  );

  try {
    await runScenarios(
      [turnsTheDefaultIntoLight, changesOnceForEachClick, leavesTheToggleAsItWas],
      async (scenario) => {
        await setEnabled(true);
        schemes = [];
        await scenario();
      },
    );
  } finally {
    interfaceSettings.disconnect(changedId);
    interfaceSettings.set_string('color-scheme', scheme);
  }
}
