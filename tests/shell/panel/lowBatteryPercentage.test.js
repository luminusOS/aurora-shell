import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
  changeSettings,
  expect,
  EXTENSION_UUID,
  waitForExtension,
  waitForFrame,
} from '../support/testUtils.js';

const CHARGING = 1;
const DISCHARGING = 2;

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  const settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
  const indicator = await waitForFrame(
    () => Main.panel.statusArea.quickSettings._system,
    'the power indicator',
  );
  const { powerToggle } = indicator._systemItem;
  const setBattery = (State, Percentage) => {
    powerToggle._proxy = { IsPresent: true, IconName: 'battery', State, Percentage };
    powerToggle._sync();
  };
  const expectShown = (isShown, situation) =>
    expect(indicator._percentageLabel.visible === isShown, `${situation} is wrong`);

  settings.set_boolean('show-battery-percentage', false);
  changeSettings({ 'module-low-battery-percentage': true });
  setBattery(DISCHARGING, 80);
  expectShown(false, 'A battery that is almost full');
  setBattery(DISCHARGING, 30);
  expectShown(false, 'A battery that is not low yet');
  setBattery(DISCHARGING, 29);
  expectShown(true, 'A low battery');
  expect(indicator._percentageLabel.text.includes('29'), 'The percentage is another one');
  setBattery(CHARGING, 29);
  expectShown(false, 'A low battery that charges');

  setBattery(DISCHARGING, 10);
  changeSettings({ 'module-low-battery-percentage': false });
  expectShown(false, 'A low battery without the module');
  changeSettings({ 'module-low-battery-percentage': true });
  expectShown(true, 'A battery that was low before the module');
  expect(
    !settings.get_boolean('show-battery-percentage'),
    'The setting of the user changes, and stays so if the battery ends',
  );

  settings.set_boolean('show-battery-percentage', true);
  setBattery(DISCHARGING, 80);
  expectShown(true, 'What the user wants');
  settings.set_boolean('show-battery-percentage', false);
  expectShown(false, 'What the user no longer wants');
}
