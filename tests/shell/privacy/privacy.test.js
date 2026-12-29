import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { createInput } from '../support/input.js';
import {
  changeSettings,
  ensureOverviewHidden,
  expect,
  EXTENSION_UUID,
  runScenarios,
  waitForExtension,
  waitForFrame,
  waitForTiming,
} from '../support/testUtils.js';

const { panel } = Main;
const { screenSharing: indicator, quickSettings } = panel.statusArea;
const notifications = new Gio.Settings({ schema_id: 'org.gnome.desktop.notifications' });
const AWAY = [300, 400];

/** Lists what the panel shows, except for the indicator that the screen is shared. */
function getShown() {
  return [panel._leftBox, panel._centerBox, ...panel._rightBox.get_children()].filter(
    (actor) => actor !== indicator.container && actor.opacity > 0,
  );
}

const isHidden = () => getShown().length === 0 && indicator.container.opacity === 255;
const isWhole = () =>
  [panel._leftBox, panel._centerBox, ...panel._rightBox.get_children()].every(
    ({ opacity }) => opacity === 255,
  );

async function hidesThePanel(input) {
  indicator.show();
  await waitForFrame(isHidden, 'the panel to hide');
  await input.hover(quickSettings);
  await waitForFrame(isWhole, 'the panel to show under the pointer');
  await input.moveTo(AWAY);
  await waitForFrame(isHidden, 'the panel to hide from others again');
  indicator.hide();
  await waitForFrame(isWhole, 'the panel to come back');
}

async function hidesThePanelInTheOverview() {
  Main.overview.show();
  await waitForFrame(() => !Main.overview.animationInProgress, 'the overview');
  indicator.show();
  await waitForFrame(isHidden, 'the panel to hide in the overview');
}

async function hidesThePanelUnderThePointer(input) {
  await input.hover(quickSettings);
  indicator.show();
  await waitForFrame(isHidden, 'the panel to hide under the pointer');
  indicator.hide();
  await waitForFrame(isWhole, 'the panel to come back');

  Main.overview.show();
  await waitForFrame(() => !Main.overview.animationInProgress, 'the overview');
  indicator.show();
  await waitForFrame(isHidden, 'the panel to hide under the pointer in the overview');
}

async function hidesThePanelAfterTheOverview(input) {
  indicator.show();
  await input.hover(quickSettings);
  await waitForFrame(isWhole, 'the panel to show under the pointer');
  Main.overview.show();
  await waitForFrame(() => !Main.overview.animationInProgress, 'the overview');
  await input.moveTo(AWAY);
  await waitForTiming(400, 'negative check: longer than the animation');
  expect(isWhole(), 'The panel leaves the overview');
  await ensureOverviewHidden();
  await waitForFrame(isHidden, 'the panel to hide again');
}

async function givesThePanelBack(input) {
  indicator.show();
  await waitForFrame(isHidden, 'the panel to hide');
  changeSettings({ 'privacy-panel': false });
  expect(isWhole(), 'The panel stays hidden without the option');
  changeSettings({ 'privacy-panel': true });
  await waitForFrame(isHidden, 'the panel to hide with the option');
  changeSettings({ 'module-privacy': false });
  expect(isWhole(), 'The panel stays hidden without the module');
  await input.hover(quickSettings);
  await input.moveTo(AWAY);
  await waitForTiming(400, 'negative check: longer than the animation');
  expect(isWhole(), 'The pointer hides the panel without the module');
}

async function mutesNotifications() {
  const isMuted = () => !notifications.get_boolean('show-banners');
  for (const time of ['first', 'second']) {
    indicator.show();
    expect(isMuted(), `Notifications show the ${time} time`);
    if (time === 'first') notifications.set_boolean('show-banners', true);
    indicator.hide();
    expect(!isMuted(), `Notifications stay off after the ${time} time`);
  }

  notifications.set_boolean('show-banners', false);
  indicator.show();
  indicator.hide();
  expect(isMuted(), 'Notifications that the user turned off come back');

  notifications.set_boolean('show-banners', true);
  indicator.show();
  changeSettings({ 'privacy-dnd-on-share': false });
  expect(!isMuted(), 'Notifications stay off without the option');
  changeSettings({ 'privacy-dnd-on-share': true });
  expect(isMuted(), 'The option ignores a screen that is shared already');
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  await ensureOverviewHidden();
  const interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
  interfaceSettings.set_boolean('enable-hot-corners', false);
  const input = createInput();
  await runScenarios(
    [
      hidesThePanel,
      hidesThePanelInTheOverview,
      hidesThePanelUnderThePointer,
      hidesThePanelAfterTheOverview,
      givesThePanelBack,
      mutesNotifications,
    ],
    async (scenario) => {
      await input.moveTo(AWAY);
      notifications.reset('show-banners');
      changeSettings({
        'module-privacy': true,
        'privacy-panel': true,
        'privacy-dnd-on-share': true,
      });
      try {
        await scenario(input);
      } finally {
        indicator.hide();
        await ensureOverviewHidden();
      }
    },
  );
}
