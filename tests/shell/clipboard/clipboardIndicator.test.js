import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
  getClipboardManager,
  runClipboardScenarios,
  setClipboardEnabled,
} from '../support/clipboard.js';
import { createInput } from '../support/input.js';
import {
  changeSettings,
  ensureOverviewHidden,
  expect,
  EXTENSION_UUID,
  getAuroraSettings,
  waitForExtension,
  waitForLayout,
} from '../support/testUtils.js';

const INDICATOR_KEY = 'clipboard-history-indicator';

let input = null;

function getIndicator() {
  return Main.panel.statusArea['aurora-clipboard-history'];
}

async function indicatorStaysBesideQuickSettings() {
  const { container } = Main.panel.statusArea.quickSettings;
  const box = container.get_parent();
  const expectBeside = (action) =>
    expect(
      getIndicator().container.get_next_sibling() === container,
      `${action}: the indicator is not beside Quick Settings`,
    );

  getAuroraSettings().set_boolean(INDICATOR_KEY, false);
  getAuroraSettings().set_boolean(INDICATOR_KEY, true);
  expectBeside('Adding it');

  const [first, last] = [new St.Widget(), new St.Widget()];
  box.insert_child_at_index(first, 0);
  box.insert_child_below(last, container);
  expectBeside('Adding others');
  expect(box.first_child === first, 'Another indicator was moved too');
  first.destroy();
  last.destroy();
}

async function indicatorOpensAndClosesThePanel() {
  const indicator = getIndicator();
  await waitForLayout();
  expect(
    indicator.accessible_role === Atk.Role.PUSH_BUTTON && indicator.can_focus,
    'The indicator is not a button that the keyboard and screen readers can use',
  );
  const places = new Set();
  const expectOpen = (action) => {
    const { panel } = getClipboardManager();
    expect(panel, `${action} did not open the panel`);
    places.add(panel.get_position().join());
    return panel;
  };

  for (const key of ['Return', 'KP_Enter', 'space']) {
    indicator.grab_key_focus();
    await input.press(Clutter[`KEY_${key}`]);
    expectOpen(key);
    await input.press(Clutter.KEY_Escape);
    expect(!getClipboardManager().panel, 'Escape did not close the panel');
    expect(global.stage.get_key_focus() === indicator, 'The indicator did not get its focus back');
  }

  await input.click(indicator);
  const panel = expectOpen('A click');
  expect(places.size === 1, `The panel opens in different places: ${[...places].join(' and ')}`);
  const [, bottom] = indicator
    .get_transformed_position()
    .map((start, axis) => start + indicator.get_size()[axis]);
  expect(panel.y >= bottom, `The panel starts at ${panel.y}, above the end of the top bar`);
  const color = panel.get_theme_node().get_background_color().to_string();
  const { box } = Main.panel.statusArea.quickSettings.menu;
  const expected = box.get_theme_node().get_background_color().to_string();
  expect(color === expected, `The panel is ${color}, but Quick Settings is ${expected}`);

  await input.click(indicator);
  expect(!getClipboardManager().panel, 'A second click did not close the panel');
}

async function indicatorFollowsItsSettings() {
  const settings = getAuroraSettings();
  settings.set_boolean(INDICATOR_KEY, false);
  expect(!getIndicator(), 'The indicator outlived its setting');
  settings.set_boolean(INDICATOR_KEY, true);
  expect(getIndicator(), 'The indicator did not come back');
  await setClipboardEnabled(false);
  expect(!getIndicator(), 'The indicator outlived the module');
  await setClipboardEnabled(true);
  expect(getIndicator(), 'The indicator did not come back with the module');
}

async function failedStartLeavesNoIndicator() {
  const { statusArea } = Main.panel;
  const { quickSettings } = statusArea;
  await setClipboardEnabled(false);
  statusArea.quickSettings = null;
  try {
    changeSettings({ 'module-clipboard-history': true });
  } finally {
    statusArea.quickSettings = quickSettings;
  }
  expect(!getIndicator(), 'The indicator stays although the module did not start');
  changeSettings({ 'module-clipboard-history': false });
  await setClipboardEnabled(true);
  expect(getIndicator(), 'The module does not start after a failure');
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  await ensureOverviewHidden();
  getAuroraSettings().set_boolean(INDICATOR_KEY, true);

  // The pointer starts in the hot corner, so the first motion would open the overview.
  const interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
  interfaceSettings.set_boolean('enable-hot-corners', false);
  input = createInput();

  await runClipboardScenarios([
    indicatorStaysBesideQuickSettings,
    indicatorOpensAndClosesThePanel,
    indicatorFollowsItsSettings,
    failedStartLeavesNoIndicator,
  ]);
}
