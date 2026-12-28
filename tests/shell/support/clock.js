import GnomeDesktop from 'gi://GnomeDesktop';
import GObject from 'gi://GObject';

const MINUTE_MS = 60_000;
const { WallClock } = GnomeDesktop;
const { now: getRealTime } = Date;

const clocks = new Set();
let time = 0;

const StoppedClock = GObject.registerClass(
  {
    Properties: {
      clock: GObject.ParamSpec.string('clock', null, null, GObject.ParamFlags.READABLE, ''),
    },
  },
  class StoppedClock extends GObject.Object {
    constructor() {
      super();
      clocks.add(this);
    }
  },
);

/** Stops the time of the modules that are enabled after this, which `passMinutes()` moves. */
export function stopClock() {
  time = getRealTime();
  Date.now = () => time;
  GnomeDesktop.WallClock = StoppedClock;
}

export function restoreClock() {
  Date.now = getRealTime;
  GnomeDesktop.WallClock = WallClock;
  clocks.clear();
}

/** Does what the clock does every second if it shows the seconds. */
export function tick() {
  for (const clock of clocks) clock.notify('clock');
}

export function passMinutes(count) {
  for (let minute = 0; minute < count; minute++) {
    time += MINUTE_MS;
    tick();
  }
}
