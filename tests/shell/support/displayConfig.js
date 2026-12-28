import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { waitForCondition } from './testUtils.js';

function callDisplayConfig(method, parameters) {
  return new Promise((resolve, reject) => {
    Gio.DBus.session.call(
      'org.gnome.Mutter.DisplayConfig',
      '/org/gnome/Mutter/DisplayConfig',
      'org.gnome.Mutter.DisplayConfig',
      method,
      parameters,
      null,
      Gio.DBusCallFlags.NONE,
      -1,
      null,
      (connection, result) => {
        try {
          resolve(connection.call_finish(result));
        } catch (error) {
          reject(error);
        }
      },
    );
  });
}

const findMode = (modes, property) =>
  modes.find((candidate) => candidate[6][property]?.deepUnpack());

export function findCompatibleMode(modes, scale) {
  const compatible = (mode) => {
    const width = mode[1] / scale;
    const height = mode[2] / scale;
    return (
      Math.abs(width - Math.round(width)) < 0.01 && Math.abs(height - Math.round(height)) < 0.01
    );
  };
  const current = findMode(modes, 'is-current');
  if (current && compatible(current)) return current;
  return modes.find(compatible);
}

/**
 * Lay the monitors out side by side, each at its own scale, and wait for the Shell to adopt it.
 *
 * @param {number[]} scales One scale per monitor, in the order Mutter lists them. Those without a
 *   scale are turned off.
 * @param {(modes: unknown[], scale: number) => unknown} [pickMode] Optional mode selector per monitor.
 */
export async function setMonitorScales(scales, pickMode) {
  const state = await callDisplayConfig('GetCurrentState', null);
  const [serial, monitors] = state.deepUnpack();
  let x = 0;
  const logicalMonitors = monitors.slice(0, scales.length).map((monitor, index) => {
    const connector = monitor[0][0];
    const mode = pickMode
      ? pickMode(monitor[1], scales[index])
      : findMode(monitor[1], 'is-current') || findMode(monitor[1], 'is-preferred');
    if (!mode) throw new Error(`No mode supports scale ${scales[index]} for ${connector}`);
    const layout = [x, 0, scales[index], 0, index === 0, [[connector, mode[0], {}]]];
    x += Math.round(mode[1] / scales[index]);

    return layout;
  });

  await callDisplayConfig(
    'ApplyMonitorsConfig',
    new GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})', [serial, 1, logicalMonitors, {}]),
  );
  await waitForCondition({
    evaluate: () =>
      Main.layoutManager.monitors.length === scales.length &&
      scales.every(
        (scale, index) => Math.abs(global.display.get_monitor_scale(index) - scale) < 0.01,
      ),
    signals: [[Main.layoutManager, 'monitors-changed']],
    description: `monitors to adopt the scales ${scales.join(', ')}`,
  });
}
