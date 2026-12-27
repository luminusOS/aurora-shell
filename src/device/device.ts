import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { callAsync } from '~/core/callAsync.ts';
import { LifecycleScope } from '~/core/lifecycleScope.ts';
import { createManagedLater } from '~/core/managedLater.ts';
import {
  createDeviceSnapshot,
  sameDeviceSnapshot,
  type DeviceSnapshot,
  type InputPresence,
  type MonitorInput,
} from '~/device/runtime.ts';
import type { RuntimeCapability } from '~/module.ts';

export type DeviceChangeListener = (snapshot: DeviceSnapshot) => void;

export interface DeviceService {
  readonly current: DeviceSnapshot;
  subscribeChanged(listener: DeviceChangeListener): () => void;
  destroy(): void;
}

const SENSOR_NAME = 'net.hadess.SensorProxy';
const SENSOR_PATH = '/net/hadess/SensorProxy';
const MODEM_MANAGER_NAME = 'org.freedesktop.ModemManager1';
const SENSOR_CAPABILITIES: Readonly<Record<string, RuntimeCapability>> = {
  HasAccelerometer: 'accelerometer',
  HasAmbientLight: 'light-sensor',
  HasProximity: 'proximity-sensor',
};

export class DefaultDeviceService implements DeviceService {
  private readonly _scope = new LifecycleScope();
  private readonly _nextFrame = createManagedLater(this._scope);
  private readonly _listeners = new Set<DeviceChangeListener>();
  private readonly _seat = global.stage.context.get_backend().get_default_seat();
  private _sensors: Gio.DBusProxy | null = null;
  private _hasModemManager = false;
  private _snapshot = this._detect();

  constructor() {
    const queueRefresh = () => this._queueRefresh();
    this._scope.connect(Main.layoutManager, 'monitors-changed', queueRefresh);
    this._scope.connect(this._seat, 'device-added', queueRefresh);
    this._scope.connect(this._seat, 'device-removed', queueRefresh);

    const setModemManager = (isRunning: boolean) => {
      this._hasModemManager = isRunning;
      this._queueRefresh();
    };
    const watchId = Gio.bus_watch_name(
      Gio.BusType.SYSTEM,
      MODEM_MANAGER_NAME,
      Gio.BusNameWatcherFlags.NONE,
      () => setModemManager(true),
      () => setModemManager(false),
    );
    this._scope.onDispose(() => Gio.bus_unwatch_name(watchId));
    void this._watchSensors();
  }

  get current(): DeviceSnapshot {
    return this._snapshot;
  }

  subscribeChanged(listener: DeviceChangeListener): () => void {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  destroy(): void {
    this._scope.dispose();
    this._listeners.clear();
  }

  /** The proxy has properties only while the service runs, and tells when that changes. */
  private async _watchSensors(): Promise<void> {
    const cancellable = new Gio.Cancellable();
    this._scope.onDispose(() => cancellable.cancel());
    try {
      const sensors = await callAsync(
        (callback) =>
          Gio.DBusProxy.new_for_bus(
            Gio.BusType.SYSTEM,
            Gio.DBusProxyFlags.DO_NOT_AUTO_START,
            null,
            SENSOR_NAME,
            SENSOR_PATH,
            SENSOR_NAME,
            cancellable,
            callback,
          ),
        (result) => Gio.DBusProxy.new_for_bus_finish(result),
      );
      this._sensors = sensors;
      this._scope.connect(sensors, 'g-properties-changed', () => this._queueRefresh());
      this._queueRefresh();
    } catch {
      // A device without a system bus has no sensors either.
    }
  }

  private _queueRefresh(): void {
    this._nextFrame.schedule(() => {
      const snapshot = this._detect();
      if (sameDeviceSnapshot(this._snapshot, snapshot)) return;

      this._snapshot = snapshot;
      for (const listener of this._listeners) listener(snapshot);
    });
  }

  private _detect(): DeviceSnapshot {
    const input = this._detectInputs();
    return createDeviceSnapshot(this._detectMonitors(), input, this._detectCapabilities(input));
  }

  private _detectMonitors(): MonitorInput[] {
    const logicalMonitors = global.backend.get_monitor_manager().get_logical_monitors() || [];
    const builtins = logicalMonitors.filter((logicalMonitor) =>
      logicalMonitor.get_monitors().some((monitor) => monitor.is_builtin()),
    );
    const builtinIndices = builtins.map((logicalMonitor) => logicalMonitor.get_number());
    return (Main.layoutManager.monitors || []).map(
      ({ index, x, y, width, height, geometry_scale: scale }) => ({
        index,
        x,
        y,
        width,
        height,
        scale,
        isBuiltin: builtinIndices.includes(index),
      }),
    );
  }

  private _detectInputs(): InputPresence {
    const types = this._seat.list_devices().map((device) => device.get_device_type());
    return {
      touch: types.includes(Clutter.InputDeviceType.TOUCHSCREEN_DEVICE),
      pointer: types.includes(Clutter.InputDeviceType.POINTER_DEVICE),
      keyboard: types.includes(Clutter.InputDeviceType.KEYBOARD_DEVICE),
    };
  }

  private _detectCapabilities({ touch }: InputPresence): ReadonlySet<RuntimeCapability> {
    const capabilities = new Set<RuntimeCapability>();
    if (touch) capabilities.add('touch');
    if (hasBacklight()) capabilities.add('backlight');
    if (this._hasModemManager) capabilities.add('cellular');
    for (const [property, capability] of Object.entries(SENSOR_CAPABILITIES)) {
      if (this._sensors?.get_cached_property(property)?.unpack()) capabilities.add(capability);
    }
    return capabilities;
  }
}

function hasBacklight(): boolean {
  try {
    return GLib.Dir.open('/sys/class/backlight', 0).read_name() !== null;
  } catch {
    return false;
  }
}
