import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { EventEmitter } from 'resource:///org/gnome/shell/misc/signals.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { logger } from '~/core/logger.ts';
import { createManagedTimeout, type ManagedTimeout } from '~/core/mainLoop.ts';
import type { SettingsManager } from '~/core/settings.ts';

import { CALIBRATIONS_KEY } from './calibrationProfiles.ts';
import {
  describeExternalDisplays,
  type DisplayDescription,
  type MonitorIdentity,
} from './ddcDisplays.ts';
import { DdcutilServiceClient, isServiceMissingError } from './ddcutilService.ts';
import { ExternalDisplay } from './externalDisplay.ts';

const LOG_PREFIX = 'ExternalBrightness';
// Coalesces the bursts of service, connection and monitor notifications that one event produces.
const REFRESH_DELAY_MS = 500;
// DDC/CI on a newly connected monitor is often not ready as soon as Mutter reports it.
const HOTPLUG_REFRESH_DELAY_MS = 1500;

function getMonitors(): MonitorIdentity[] {
  const monitors = global.backend.get_monitor_manager().get_monitors() || [];
  return monitors.map((monitor) => ({
    vendor: monitor.get_vendor() || '',
    product: monitor.get_product() || '',
    serial: monitor.get_serial() || '',
    displayName: monitor.get_display_name() || '',
    connector: monitor.get_connector() || '',
    // GNOME's brightness manager only controls the backlights of active monitors.
    hasBacklight: monitor.is_active() && monitor.get_backlight() !== null,
  }));
}

function describeConnections(): string {
  const connections = getMonitors().map(({ connector, vendor, product, serial }) =>
    [connector, vendor, product, serial].join('\t'),
  );
  return connections.sort().join('\n');
}

/**
 * The displays that ddcutil-service can reach. `changed` tells that the list, the range of a
 * display or whether it takes changes is another one, but not that its brightness is.
 */
export class ExternalDisplays extends EventEmitter<{ changed: [] }> {
  private readonly _displays = new Map<string, ExternalDisplay>();
  private readonly _service: DdcutilServiceClient;
  private readonly _refreshTimer: ManagedTimeout;
  private _refreshCalls = new Gio.Cancellable();
  private _connections = describeConnections();
  private _needsDetection = false;
  // Only the first refresh may start the service: one D-Bus activation each time it is enabled.
  private _mayStartService = true;
  private _reportedServiceMissing = false;

  constructor(
    scope: LifecycleScope,
    private readonly _settings: SettingsManager,
  ) {
    super();
    scope.onDispose(() => {
      this._refreshCalls.cancel();
      for (const display of this.list) display.destroy();
    });
    this._refreshTimer = createManagedTimeout(scope);
    this._service = new DdcutilServiceClient(scope, {
      onDisplaysChanged: () => this._queueRefresh(),
      onServiceVanished: () => {
        this._suspend();
        this._keepOnly(new Set());
      },
      onBrightnessChanged: (displayNumber, edid, value) => {
        for (const display of this.list) display.followChange(displayNumber, edid, value);
      },
    });
    scope.connect(Main.layoutManager, 'monitors-changed', () => this._handleMonitorsChanged());
    scope.connect(_settings, `changed::${CALIBRATIONS_KEY}`, () => void this._applyCalibrations());
    this._queueRefresh();
  }

  get list(): ExternalDisplay[] {
    return [...this._displays.values()];
  }

  private _handleMonitorsChanged(): void {
    // monitors-changed also fires for scale, mode, arrangement and HDR changes. A DDC detection
    // blocks the service's main loop, so it only runs when a monitor was connected, removed or
    // swapped on a connector; other changes only list the displays again, which still updates
    // names and backlight-controlled monitors.
    const connections = describeConnections();
    if (connections !== this._connections) this._needsDetection = true;
    this._connections = connections;
    this._queueRefresh();
  }

  private _queueRefresh(): void {
    this._suspend();
    const delay = this._needsDetection ? HOTPLUG_REFRESH_DELAY_MS : REFRESH_DELAY_MS;
    this._refreshTimer.schedule(delay, () => void this._refresh());
  }

  /** Abandons a refresh in progress. Until the next one, no display can be told from another. */
  private _suspend(): void {
    this._refreshCalls.cancel();
    this._refreshCalls = new Gio.Cancellable();
    for (const display of this.list) display.suspend();
    this.emit('changed');
  }

  private async _refresh(): Promise<void> {
    const cancellable = this._refreshCalls;
    const request = { redetect: this._needsDetection, startService: this._mayStartService };
    this._needsDetection = false;
    this._mayStartService = false;

    let descriptions: DisplayDescription[];
    try {
      const detected = await this._service.detectDisplays(request, cancellable);
      descriptions = describeExternalDisplays(detected, getMonitors());
    } catch (e) {
      if (!cancellable.is_cancelled()) this._reportFailure(e);
      return;
    }

    this._reportedServiceMissing = false;
    this._keepOnly(new Set(descriptions.map(({ key }) => key)));

    // Reads run one at a time: the service handles calls in order, and a display that fails DDC
    // retries for seconds, which would push parallel reads past their timeout.
    for (const description of descriptions) {
      const display =
        this._displays.get(description.key) ||
        new ExternalDisplay(this._service, this._settings, description);
      await display.confirm(description, cancellable);
      if (cancellable.is_cancelled()) return;

      if (display.reportedMax > 0) this._displays.set(description.key, display);
      this.emit('changed');
    }
  }

  private _keepOnly(keys: ReadonlySet<string>): void {
    for (const [key, display] of this._displays) {
      if (keys.has(key)) continue;

      display.destroy();
      this._displays.delete(key);
    }
    this.emit('changed');
  }

  /** Never writes brightness. Reading again checks that a range is still meant for its display. */
  private async _applyCalibrations(): Promise<void> {
    const cancellable = this._refreshCalls;
    const { list } = this;
    for (const display of list) display.applyCalibration();
    this.emit('changed');

    for (const display of list) {
      if (display.isPaused || !display.isConfirmed) continue;

      await display.read(cancellable);
      if (cancellable.is_cancelled()) return;
    }
    this.emit('changed');
  }

  private _reportFailure(error: unknown): void {
    if (!isServiceMissingError(error)) {
      // The displays stay: a timeout or ddcutil error does not mean that they are gone.
      logger.warn(`Failed to detect DDC/CI displays: ${error}`, { prefix: LOG_PREFIX });
      return;
    }
    if (this._reportedServiceMissing) return;

    this._reportedServiceMissing = true;
    logger.log('ddcutil-service is not available; external display brightness stays off', {
      prefix: LOG_PREFIX,
    });
  }
}
