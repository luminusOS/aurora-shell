import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { getRemoteError } from '~/core/ioErrors.ts';
import type { LifecycleScope } from '~/core/lifecycleScope.ts';

import {
  parseDetectedDisplays,
  type DdcDisplay,
  type DetectedDisplayTuple,
  type DisplaySelector,
} from './ddcDisplays.ts';

const BUS_NAME = 'com.ddcutil.DdcutilService';
const OBJECT_PATH = '/com/ddcutil/DdcutilObject';
const INTERFACE_NAME = 'com.ddcutil.DdcutilInterface';
const DBUS_TIMEOUT_MS = 10_000;
const BRIGHTNESS_VCP_CODE = 0x10;
const CLIENT_CONTEXT = 'aurora-shell-external-brightness';
// GDBus rejects a reply of any other type, so the unpacked values match their declared types.
const DETECTION_REPLY = '(ia(iiisssqsu)is)';
const GET_VCP_REPLY = '(qqsis)';
const SET_VCP_REPLY = '(is)';

const SERVICE_MISSING_ERRORS = [
  'org.freedesktop.DBus.Error.ServiceUnknown',
  'org.freedesktop.DBus.Error.NameHasNoOwner',
  'org.freedesktop.DBus.Error.Spawn.ExecFailed',
  'org.freedesktop.DBus.Error.Spawn.ChildExited',
  'org.freedesktop.DBus.Error.Spawn.ServiceNotFound',
  'org.freedesktop.systemd1.NoSuchUnit',
];

export type BrightnessReading = {
  current: number;
  max: number;
};

export type DetectionRequest = {
  /** Run a new detection instead of returning the service's last list, after a hotplug. */
  redetect: boolean;
  /** Allow D-Bus activation to start the service; otherwise the call fails when it is absent. */
  startService: boolean;
};

type DdcutilServiceCallbacks = {
  /** The service appeared, reported a display connection change or finished (re)initializing. */
  onDisplaysChanged: () => void;
  onServiceVanished: () => void;
  /** Another client changed a display's brightness; it may identify the display by either value. */
  onBrightnessChanged: (displayNumber: number, edid: string, value: number) => void;
};

/** True when the D-Bus error means ddcutil-service is not installed, not running or failed to start. */
export function isServiceMissingError(error: unknown): boolean {
  return SERVICE_MISSING_ERRORS.includes(getRemoteError(error));
}

/**
 * Client for ddcutil-service on the session bus.
 *
 * Only a detection made with `startService` may start the service through D-Bus activation, so a
 * service that is stopped or keeps crashing is not respawned by every refresh or slider move.
 */
export class DdcutilServiceClient {
  constructor(
    scope: LifecycleScope,
    private readonly _callbacks: DdcutilServiceCallbacks,
  ) {
    const { session } = Gio.DBus;
    const watchId = session.watch_name(
      BUS_NAME,
      Gio.BusNameWatcherFlags.NONE,
      () => _callbacks.onDisplaysChanged(),
      () => _callbacks.onServiceVanished(),
    );
    const subscriptionId = session.signal_subscribe(
      BUS_NAME,
      INTERFACE_NAME,
      null,
      OBJECT_PATH,
      null,
      Gio.DBusSignalFlags.NONE,
      (_connection, _sender, _path, _interface, signalName, parameters) =>
        this._handleSignal(signalName, parameters),
    );
    scope.onDispose(() => {
      session.unwatch_name(watchId);
      session.signal_unsubscribe(subscriptionId);
    });
  }

  async detectDisplays(
    { redetect, startService }: DetectionRequest,
    cancellable: Gio.Cancellable,
  ): Promise<DdcDisplay[]> {
    const flags = startService ? Gio.DBusCallFlags.NONE : Gio.DBusCallFlags.NO_AUTO_START;
    const detect = async (method: string): Promise<DdcDisplay[]> => {
      const [, displays] = await this._call<[number, DetectedDisplayTuple[]]>(
        method,
        new GLib.Variant('(u)', [0]),
        DETECTION_REPLY,
        cancellable,
        flags,
      );
      return parseDetectedDisplays(displays);
    };

    if (redetect) return detect('Detect');

    try {
      return await detect('ListDetected');
    } catch (e) {
      // Services older than 1.0.14 cannot return their last detection.
      if (getRemoteError(e) !== 'org.freedesktop.DBus.Error.UnknownMethod') throw e;

      return detect('Detect');
    }
  }

  async getBrightness(
    { displayNumber, edid }: DisplaySelector,
    cancellable: Gio.Cancellable,
  ): Promise<BrightnessReading> {
    const [current, max] = await this._call<[number, number]>(
      'GetVcp',
      new GLib.Variant('(isyu)', [displayNumber, edid, BRIGHTNESS_VCP_CODE, 0]),
      GET_VCP_REPLY,
      cancellable,
    );
    return { current, max };
  }

  async setBrightness({ displayNumber, edid }: DisplaySelector, value: number): Promise<void> {
    await this._call(
      'SetVcpWithContext',
      new GLib.Variant('(isyqsu)', [
        displayNumber,
        edid,
        BRIGHTNESS_VCP_CODE,
        value,
        CLIENT_CONTEXT,
        0,
      ]),
      SET_VCP_REPLY,
    );
  }

  /** Every reply ends with ddcutil's status and message, after the values. */
  private async _call<Values extends unknown[]>(
    method: string,
    parameters: GLib.Variant,
    replyType: string,
    cancellable: Gio.Cancellable | null = null,
    flags = Gio.DBusCallFlags.NO_AUTO_START,
  ): Promise<Values> {
    const reply = await Gio.DBus.session.call(
      BUS_NAME,
      OBJECT_PATH,
      INTERFACE_NAME,
      method,
      parameters,
      new GLib.VariantType(replyType),
      flags,
      DBUS_TIMEOUT_MS,
      cancellable,
    );
    const values = reply.deepUnpack() as [...Values, number, string];
    const [status, message] = values.slice(-2);
    if (status !== 0) throw new Error(`${method} failed with ddcutil status ${status}: ${message}`);

    return values as unknown[] as Values;
  }

  private _handleSignal(signalName: string, parameters: GLib.Variant): void {
    if (signalName === 'ConnectedDisplaysChanged' || signalName === 'ServiceInitialized') {
      this._callbacks.onDisplaysChanged();
      return;
    }

    if (signalName !== 'VcpValueChanged') return;

    const [displayNumber, edid, vcpCode, value, , context] = parameters.deepUnpack() as [
      number,
      string,
      number,
      number,
      string,
      string,
      number,
    ];
    if (vcpCode !== BRIGHTNESS_VCP_CODE || context === CLIENT_CONTEXT) return;

    this._callbacks.onBrightnessChanged(displayNumber, edid, value);
  }
}
