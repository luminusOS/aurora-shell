import Gio from 'gi://Gio';

import {
  EXTENSION_UUID,
  expect,
  getAuroraSettings,
  runScenarios,
  waitForCondition,
  waitForExtension,
  waitForModuleState,
  waitForTiming,
} from '../support/testUtils.js';

const MODULE_KEY = 'module-auto-theme-switcher';

const RealDate = globalThis.Date;
const settings = getAuroraSettings();
const interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
const getScheme = () => interfaceSettings.get_string('color-scheme');

/** Makes it any time of the day for the Shell. */
function setTime(hours, minutes = 0) {
  const now = new RealDate();
  const offset = new RealDate(now).setHours(hours, minutes, 0, 0) - now;
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length > 0 ? args : [RealDate.now() + offset]));
    }
  };
}

function setSchedule(style, hours, minutes = 0) {
  settings.set_int(`auto-theme-switcher-${style}-hours`, hours);
  settings.set_int(`auto-theme-switcher-${style}-minutes`, minutes);
}

async function setEnabled(enabled) {
  settings.set_boolean(MODULE_KEY, enabled);
  await waitForModuleState(settings, MODULE_KEY, 'auto-theme-switcher', enabled);
}

const waitForScheme = (scheme) =>
  waitForCondition({
    evaluate: () => getScheme() === scheme,
    signals: [[interfaceSettings, 'changed::color-scheme']],
    description: `the color scheme to be ${scheme}`,
  });

async function followsTheTimeOfTheDay() {
  for (const [hours, minutes, scheme] of [
    [6, 59, 'prefer-dark'],
    [7, 0, 'prefer-light'],
    [18, 29, 'prefer-light'],
    [18, 30, 'prefer-dark'],
  ]) {
    await setEnabled(false);
    setTime(hours, minutes);
    await setEnabled(true);
    expect(getScheme() === scheme, `At ${hours}:${minutes}, the scheme is ${getScheme()}`);
  }
}

async function staysLightAfterMidnight() {
  setSchedule('light', 20);
  setSchedule('dark', 4);
  for (const [hours, scheme] of [
    [23, 'prefer-light'],
    [3, 'prefer-light'],
    [5, 'prefer-dark'],
  ]) {
    await setEnabled(false);
    setTime(hours);
    await setEnabled(true);
    expect(getScheme() === scheme, `At ${hours}:00, the scheme is ${getScheme()}`);
  }
}

async function changesWhenTheTimeComes() {
  setTime(18, 29);
  await setEnabled(true);
  expect(getScheme() === 'prefer-light', `Before the time comes, the scheme is ${getScheme()}`);
  setTime(18, 30);
  await waitForScheme('prefer-dark');
}

async function followsAnotherSchedule() {
  // Its clock must not tick before the change is seen.
  interfaceSettings.set_boolean('clock-show-seconds', false);
  setTime(12);
  await setEnabled(true);
  expect(getScheme() === 'prefer-light', `At first, the scheme is ${getScheme()}`);
  setSchedule('dark', 11);
  await waitForScheme('prefer-dark');
}

async function leavesTheChoiceOfTheUser() {
  setTime(12);
  await setEnabled(true);
  interfaceSettings.set_string('color-scheme', 'prefer-dark');
  await waitForTiming(1500, 'negative check: the clock ticks without a change of style');
  expect(getScheme() === 'prefer-dark', 'The style that the user picked does not stay');
  setTime(20);
  await waitForTiming(1500, 'negative check: the dark style is on already');
  setTime(8);
  await waitForScheme('prefer-light');
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  const scheme = getScheme();
  settings.set_boolean('module-theme-changer', false);

  try {
    await runScenarios(
      [
        followsTheTimeOfTheDay,
        staysLightAfterMidnight,
        changesWhenTheTimeComes,
        followsAnotherSchedule,
        leavesTheChoiceOfTheUser,
      ],
      async (scenario) => {
        // The clock of GNOME ticks every second instead of every minute.
        interfaceSettings.set_boolean('clock-show-seconds', true);
        await setEnabled(false);
        setSchedule('light', 7);
        setSchedule('dark', 18, 30);
        try {
          await scenario();
        } finally {
          globalThis.Date = RealDate;
        }
      },
    );
  } finally {
    await setEnabled(false);
    interfaceSettings.reset('clock-show-seconds');
    interfaceSettings.set_string('color-scheme', scheme);
  }
}
