import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { trackLeftovers } from './support/leftovers.js';
import {
  changeSettings,
  ensureOverviewHidden,
  EXTENSION_UUID,
  expect,
  getAuroraSettings,
  importAurora,
  runScenarios,
  waitForExtension,
  waitForFrame,
  waitForLayout,
  waitForTiming,
} from './support/testUtils.js';
import { TrayClient } from './support/trayClient.js';

/** Parts of the modules that are off by default. */
const OPTIONS = [
  'clipboard-history-indicator',
  'dock-intellihide',
  'dock-window-previews',
  'shell-background-effects-menu',
  'shell-background-effects-notification',
  'shell-background-effects-overview',
  'shell-background-effects-switcher',
  'shell-background-effects-window',
];

let listLeftovers = null;

const listModules = () =>
  getAuroraSettings()
    .settings_schema.list_keys()
    .filter((key) => key.startsWith('module-'));

const isOn = (key) =>
  Main.extensionManager
    .lookup(EXTENSION_UUID)
    .stateObj._runtime.getModule(key.slice('module-'.length)) !== null;

const countActors = (actor = global.stage) =>
  actor.get_children().reduce((sum, child) => sum + countActors(child), 1);

/** Turns each module on and off while the others are off, and checks what is there after that. */
async function forEachModule(toggle) {
  const problems = [];
  for (const key of listModules()) {
    // The Shell keeps some things from the first time, such as the menus of Quick Settings.
    changeSettings({ [key]: true });
    await waitForLayout();
    changeSettings({ [key]: false });
    await waitForLayout();

    const actors = countActors();
    await toggle(key);
    const leftovers = await listLeftovers();
    const extra = countActors() - actors;
    if (extra > 0) leftovers.push(`${extra} actors`);
    if (leftovers.length > 0) problems.push(`${key} leaves ${leftovers.join(', ')}`);
  }
  expect(problems.length === 0, problems.join('\n'));
}

function leaveNothing() {
  return forEachModule(async (key) => {
    changeSettings({ [key]: true });
    expect(isOn(key), `${key} does not start`);
    await waitForTiming(300, 'delay: what a module starts in the background');
    changeSettings({ [key]: false });
    expect(!isOn(key), `${key} does not stop`);
  });
}

/** Another version of the Shell could make a module fail at any point while it starts. */
async function leaveNothingWhenTheyFail() {
  const { prototype } = (await importAurora('core/lifecycleScope.js')).LifecycleScope;
  const { onDispose } = prototype;
  let countdown = 0;
  // Whatever a module only hands over after it needed something else would stay.
  prototype.onDispose = function (teardown) {
    onDispose.call(this, teardown);
    if (--countdown === 0) throw new Error('Planted');
  };
  try {
    await forEachModule((key) => {
      for (let number = 1; countdown <= 0; number++) {
        countdown = number;
        changeSettings({ [key]: true });
        changeSettings({ [key]: false });
      }
      countdown = 0;
    });
  } finally {
    prototype.onDispose = onDispose;
  }
}

async function toggleExtension(enabled) {
  const { extensionManager } = Main;
  if (enabled) extensionManager.enableExtension(EXTENSION_UUID);
  else extensionManager.disableExtension(EXTENSION_UUID);
  const { ACTIVE, INACTIVE } = ExtensionState;
  const state = enabled ? ACTIVE : INACTIVE;
  await waitForFrame(
    () => extensionManager.lookup(EXTENSION_UUID).state === state,
    `the extension to turn ${enabled ? 'on' : 'off'}`,
  );
}

async function leaveNothingWithTheExtension() {
  for (const key of listModules()) changeSettings({ [key]: true });
  await toggleExtension(false);
  await toggleExtension(true);
  await waitForTiming(500, 'delay: what the modules start in the background');
  await toggleExtension(false);
  const leftovers = await listLeftovers();
  expect(leftovers.length === 0, `The extension leaves ${leftovers.join(', ')}`);
  expect(Main.panel.visible, 'The top bar is gone');
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  await ensureOverviewHidden();
  for (const key of listModules()) changeSettings({ [key]: false });
  for (const key of OPTIONS) changeSettings({ [key]: true });
  await waitForLayout();
  new TrayClient({ IconName: 'face-smile-symbolic' }).registerWithEveryTray();
  listLeftovers = trackLeftovers();
  await runScenarios([leaveNothing, leaveNothingWhenTheyFail, leaveNothingWithTheExtension]);
}
