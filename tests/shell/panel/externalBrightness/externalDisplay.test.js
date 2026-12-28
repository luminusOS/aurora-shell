import Gio from 'gi://Gio';

import {
  EXTENSION_UUID,
  expect,
  importAurora,
  runScenarios,
  waitForExtension,
  waitForTiming,
} from '../../support/testUtils.js';

// WRITE_SPACING_MS in externalDisplay.ts, minus timer jitter.
const MIN_WRITE_GAP_MS = 140;

/** Does what ddcutil-service does with one display. */
class FakeService {
  brightness = 40;
  max = 100;
  isFailing = false;
  holdsAnswers = false;
  calls = [];
  _held = [];

  getBrightness({ edid, displayNumber }) {
    const reading = { current: this.brightness, max: this.max };
    return this._answer(`read ${edid || displayNumber}`, () => reading);
  }

  setBrightness({ edid, displayNumber }, value) {
    return this._answer(`write ${value} to ${edid || displayNumber}`, () => {
      this.brightness = value;
    });
  }

  release() {
    this.holdsAnswers = false;
    for (const answer of this._held.splice(0)) answer();
  }

  _answer(text, getResult) {
    this.calls.push({ text, time: Date.now() });
    const { isFailing } = this;
    return new Promise((resolve, reject) => {
      const answer = () => (isFailing ? reject(new Error('No answer')) : resolve(getResult()));
      if (this.holdsAnswers) this._held.push(answer);
      else answer();
    });
  }
}

const describeDisplay = (changes = {}) => ({
  key: 'EDID',
  display: { manufacturerId: 'TST', modelName: 'TEST-27', productCode: 0x27 },
  selector: { displayNumber: -1, edid: 'EDID' },
  name: 'Test 27',
  connector: null,
  ...changes,
});

let ExternalDisplay = null;
let service = null;
let display = null;
let calibrations = [];
let notifications = 0;

const confirm = (changes) => display.confirm(describeDisplay(changes), new Gio.Cancellable());
const pause = () => waitForTiming(250, 'delay: longer than the pause between two writes');

function calibrate(mode, min = 0, max = 0) {
  calibrations = [[display.modelId, mode, min, max, 100].join(':')];
  display.applyCalibration();
}

/** Checks what the service has got since the last check. */
function expectCalls(expected, situation) {
  const calls = service.calls.splice(0).map(({ text }) => text);
  expect(
    JSON.stringify(calls) === JSON.stringify(expected),
    `${situation}, the service gets ${JSON.stringify(calls)}`,
  );
}

function expectValue(expected, situation) {
  expect(
    Math.abs(display.value - expected) < 0.0001,
    `${situation}, the value is ${display.value} instead of ${expected}`,
  );
}

async function describesTheDisplay() {
  expectValue(0.4, 'At first');
  expect(display.name === 'Test 27', `The display is called "${display.name}"`);
  expect(display.monitor === null, 'A display without a connector is on a monitor');

  const [monitor] = global.backend.get_monitor_manager().get_monitors();
  service.brightness = 70;
  service.max = 200;
  await confirm({ name: null, connector: monitor.get_connector() });
  expectValue(0.35, 'With another maximum');
  expect(display.name === 'External Display', `Without a name, it is called "${display.name}"`);
  expect(display.monitor.get_monitors().includes(monitor), 'It is on the wrong monitor');
}

async function writesOneValueAtATime() {
  for (const value of [0.5, 0.6, 0.7]) display.value = value;
  expectValue(0.7, 'After three moves');
  await pause();
  const [first, last] = service.calls;
  expectCalls(['write 50 to EDID', 'write 70 to EDID'], 'After three moves');
  expect(last.time - first.time >= MIN_WRITE_GAP_MS, 'One write came right after the other');

  display.value = 0.7;
  expectCalls([], 'With the brightness that it already has');
}

/** Moving by a fraction of a step many times has to move the display in the end. */
async function keepsFractionsOfAStep() {
  display.value = 0.404;
  expectValue(0.404, 'After a fraction of a step');
  expectCalls([], 'After a fraction of a step');
  display.value = 0.408;
  expectCalls(['write 41 to EDID'], 'After another one');
}

async function refusesChangesUntilConfirmed() {
  display.value = 0.5;
  display.value = 0.6;
  display.suspend();
  await pause();
  expectCalls(['write 50 to EDID'], 'After it was suspended');
  expect(!display.isConfirmed, 'A suspended display counts as confirmed');

  notifications = 0;
  display.value = 0.9;
  expectValue(0.6, 'After a refused change');
  expect(notifications === 1, 'A refused change is not notified, so its slider would not go back');

  await confirm({ selector: { displayNumber: 3, edid: '' } });
  expect(display.isConfirmed, 'It is still not confirmed after a new detection');
  expectValue(0.5, 'After a new detection');
  display.value = 0.9;
  expectCalls(['read 3', 'write 90 to 3'], 'After a new detection');
}

async function goesBackAfterAFailedWrite() {
  service.isFailing = true;
  display.value = 0.9;
  service.isFailing = false;
  display.value = 0.8;
  await pause();
  expectValue(0.8, 'When only the first of two writes fails');
  expectCalls(['write 90 to EDID', 'write 80 to EDID'], 'When only the first of two writes fails');

  service.isFailing = true;
  display.value = 0.2;
  await pause();
  expectValue(0.8, 'When the only write fails');
  service.holdsAnswers = true;
  display.value = 0.2;
  expectCalls(['write 20 to EDID', 'write 20 to EDID'], 'With the same change again');

  display.followChange(1, 'EDID', 55);
  service.release();
  await pause();
  expectValue(0.55, 'When another client changes it during a write that fails');
}

async function keepsNewerChangesThanAReading() {
  service.holdsAnswers = true;
  let reading = display.read(new Gio.Cancellable());
  service.holdsAnswers = false;
  display.value = 0.6;
  await pause();
  service.release();
  await reading;
  expectValue(0.6, 'With a change made during a reading');

  service.holdsAnswers = true;
  display.value = 0.7;
  display.value = 0.8;
  reading = display.read(new Gio.Cancellable());
  service.release();
  await reading;
  expectValue(0.8, 'With a change that waits for a write');
  await pause();
  expect(service.brightness === 80, `The display ends at ${service.brightness}`);
}

async function staysAsItWasWhenAReadingFails() {
  service.isFailing = true;
  await confirm();
  expect(display.isConfirmed, 'It takes no changes after a failed reading');
  expectValue(0.4, 'After a failed reading');

  service.isFailing = false;
  service.brightness = 80;
  display.suspend();
  const cancellable = new Gio.Cancellable();
  const confirmation = display.confirm(describeDisplay(), cancellable);
  cancellable.cancel();
  await confirmation;
  expect(!display.isConfirmed, 'A detection that was abandoned confirms it');
}

async function followsOtherClients() {
  display.followChange(1, 'OTHER', 90);
  expectValue(0.4, 'After a change to another display');
  display.followChange(1, 'EDID', 90);
  expectValue(0.9, 'After a change by another client');
  display.value = 0.9;
  expectCalls([], 'With the brightness that another client set');

  await confirm({ selector: { displayNumber: 2, edid: '' } });
  display.followChange(1, 'EDID', 10);
  expectValue(0.4, 'After a change to a display with the same EDID');
  display.followChange(2, 'EDID', 10);
  expectValue(0.1, 'After a change by number');
}

async function staysInTheCalibratedRange() {
  calibrate('manual', 10, 90);
  expectValue(0.375, 'With a range of its own');
  expectCalls([], 'With a range of its own');
  display.value = 1;
  await pause();
  display.value = 0;
  await pause();
  expectCalls(['write 90 to EDID', 'write 10 to EDID'], 'At both ends');

  service.holdsAnswers = true;
  display.value = 0.5;
  display.value = 1;
  calibrate('manual', 10, 60);
  expectValue(0.8, 'With another range during a write');
  service.release();
  await pause();
  expectCalls(['write 50 to EDID'], 'With another range during a write');
}

async function pausesWithoutAKnownRange() {
  calibrate('paused');
  expect(display.isPaused, 'It is not paused');
  display.value = 0.9;
  expectValue(0.4, 'While it is paused');
  expectCalls([], 'While it is paused');

  calibrate('manual', 10, 90);
  expect(!display.isPaused, 'It is still paused with a range');
  service.max = 60;
  await display.read(new Gio.Cancellable());
  expect(display.isPaused, 'A range for another maximum is in use');
  service.max = 100;
  await display.read(new Gio.Cancellable());
  expect(!display.isPaused, 'The range does not return with its maximum');
}

async function stopsWithTheDisplay() {
  display.value = 0.5;
  display.value = 0.6;
  display.destroy();
  await pause();
  expectCalls(['write 50 to EDID'], 'After it was removed');
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  ({ ExternalDisplay } = await importAurora('panel/externalBrightness/externalDisplay.js'));

  await runScenarios(
    [
      describesTheDisplay,
      writesOneValueAtATime,
      keepsFractionsOfAStep,
      refusesChangesUntilConfirmed,
      goesBackAfterAFailedWrite,
      keepsNewerChangesThanAReading,
      staysAsItWasWhenAReadingFails,
      followsOtherClients,
      staysInTheCalibratedRange,
      pausesWithoutAKnownRange,
      stopsWithTheDisplay,
    ],
    async (scenario) => {
      service = new FakeService();
      calibrations = [];
      display = new ExternalDisplay(service, { getStrv: () => calibrations }, describeDisplay());
      display.connect('notify::value', () => notifications++);
      await confirm();
      service.calls = [];
      try {
        await scenario();
      } finally {
        display.destroy();
      }
    },
  );
}
