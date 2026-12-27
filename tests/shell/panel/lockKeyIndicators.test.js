import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { createInput } from '../support/input.js';
import {
  changeSettings,
  expect,
  EXTENSION_UUID,
  waitForExtension,
  waitForFrame,
} from '../support/testUtils.js';

const getButton = () => Main.panel.statusArea['aurora-lock-key-indicators'];

function getShown() {
  const button = getButton();
  if (!button.visible) return 'nothing';

  const [box] = button.get_children();
  return box
    .get_children()
    .filter(({ visible }) => visible)
    .map(({ text }) => text)
    .join();
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  const input = createInput();
  const press = async (key, expected) => {
    await input.press(Clutter[`KEY_${key}`]);
    await waitForFrame(() => getShown() === expected, `${key} to show “${expected}”`);
  };

  changeSettings({ 'module-lock-key-indicators': true });
  expect(getShown() === 'nothing', `It shows ${getShown()} at first`);
  await press('Caps_Lock', 'CAPS');
  await press('Num_Lock', 'CAPS,NUM');
  changeSettings({ 'module-lock-key-indicators': false });
  expect(!getButton(), 'The indicator outlives the module');
  changeSettings({ 'module-lock-key-indicators': true });
  expect(getShown() === 'CAPS,NUM', 'It ignores the keys that are on already');
  await press('Caps_Lock', 'NUM');
  await press('Num_Lock', 'nothing');
}
