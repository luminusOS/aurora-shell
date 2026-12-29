import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import type Meta from 'gi://Meta';

import { LifecycleScope } from '~/core/lifecycleScope.ts';
import { logger } from '~/core/logger.ts';
import { createManagedTimeout } from '~/core/mainLoop.ts';
import type { SettingsManager } from '~/core/settings.ts';
import { gettext as _ } from '~/shared/i18n.ts';

import type { BrightnessRange } from './brightnessCalibration.ts';
import { BrightnessWriteQueue, sliderToVcpValue, vcpToSliderValue } from './brightnessWrites.ts';
import {
  CALIBRATIONS_KEY,
  findCalibrationProfile,
  REPORTED_PROFILE,
  type CalibrationProfile,
} from './calibrationProfiles.ts';
import { displayModel, selectorMatches, type DisplayDescription } from './ddcDisplays.ts';
import type { DdcutilServiceClient } from './ddcutilService.ts';

// Minimum pause between writes to one display, to keep slider drags close to the write rate of a
// monitor's own buttons.
const WRITE_SPACING_MS = 150;

/**
 * A display that changes its brightness over DDC/CI, with a `value` from 0 to 1 like the scales of
 * GNOME's brightness manager. It also notifies `value` when its name or range changes.
 */
export class ExternalDisplay extends GObject.Object {
  static {
    const { READWRITE } = GObject.ParamFlags;
    GObject.registerClass(
      { Properties: { value: GObject.ParamSpec.double('value', null, null, READWRITE, 0, 1, 0) } },
      this,
    );
  }

  private readonly _scope = new LifecycleScope();
  private readonly _writeSpacing = createManagedTimeout(this._scope);
  private readonly _writes = new BrightnessWriteQueue();
  private readonly _ownReadings = new Gio.Cancellable();
  private _isConfirmed = false;
  private _profile: CalibrationProfile = REPORTED_PROFILE;
  private _reportedMax = 0;
  /** The brightness in the display's own unit, from the moment a write starts. */
  private _raw = 0;
  private _value = 0;

  constructor(
    private readonly _service: DdcutilServiceClient,
    private readonly _settings: SettingsManager,
    private _description: DisplayDescription,
  ) {
    super();
  }

  destroy(): void {
    this._scope.dispose();
    this._ownReadings.cancel();
  }

  get name(): string {
    return this._description.name || _('External Display');
  }

  /** Identifies the monitor model for its stored calibration, without storing the model's name. */
  get modelId(): string {
    const model = displayModel(this._description.display);
    return GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, model, -1)!;
  }

  get monitor(): Meta.LogicalMonitor | null {
    const { connector } = this._description;
    const monitors = global.backend.get_monitor_manager().get_logical_monitors() || [];
    const showsDisplay = (monitor: Meta.LogicalMonitor) =>
      monitor.get_monitors().some((output) => output.get_connector() === connector);
    return monitors.find(showsDisplay) || null;
  }

  get profile(): CalibrationProfile {
    return this._profile;
  }

  get reportedMax(): number {
    return this._reportedMax;
  }

  get isConfirmed(): boolean {
    return this._isConfirmed;
  }

  get isPaused(): boolean {
    return this._range === null;
  }

  get value(): number {
    return this._value;
  }

  /** Changes nothing while the display is paused or not confirmed. */
  set value(value: number) {
    if (this._isConfirmed && this._range) {
      this._value = value;
      const raw = this._writes.request(sliderToVcpValue(value, this._range));
      if (raw !== null) void this._write(raw);
    }
    this.notify('value');
  }

  /** Refuses changes until `confirm()`, because they could reach another display. */
  suspend(): void {
    this._isConfirmed = false;
    this._writes.discardPending();
  }

  /** Reads the brightness after a detection told which display this is now. */
  async confirm(description: DisplayDescription, cancellable: Gio.Cancellable): Promise<void> {
    this._description = description;
    await this.read(cancellable);
    if (cancellable.is_cancelled()) return;

    this._isConfirmed = true;
    this.notify('value');
  }

  async read(cancellable: Gio.Cancellable): Promise<void> {
    const raw = this._raw;
    // A change made since the call is newer than its answer.
    const isNews = () => raw === this._raw && !this._writes.busy;
    try {
      const { selector } = this._description;
      const { current, max } = await this._service.getBrightness(selector, cancellable);
      if (max !== this._reportedMax) {
        this._reportedMax = max;
        this.applyCalibration();
      }
      if (isNews()) this._show(current);
    } catch (e) {
      if (cancellable.is_cancelled()) return;

      this._warn('Failed to read the brightness', e);
      if (isNews()) this._syncValue();
    }
  }

  /** Follows the stored calibration. The brightness stays the same, so `value` may change. */
  applyCalibration(): void {
    this._profile = findCalibrationProfile(
      this._settings.getStrv(CALIBRATIONS_KEY),
      this.modelId,
      this._reportedMax,
    );
    this._writes.discardPending();
    this._syncValue();
  }

  /** Follows a change made by another client, if it was to this display. */
  followChange(displayNumber: number, edid: string, raw: number): void {
    if (selectorMatches(this._description.selector, displayNumber, edid)) this._show(raw);
  }

  private get _range(): BrightnessRange | null {
    if (this._reportedMax <= 0 || this._profile.mode === 'paused') return null;

    return this._profile.mode === 'manual' ? this._profile : { min: 0, max: this._reportedMax };
  }

  private _show(raw: number): void {
    this._raw = raw;
    this._writes.noteKnownValue(raw);
    this._syncValue();
  }

  private _syncValue(): void {
    if (this._range) this._value = vcpToSliderValue(this._raw, this._range);
    this.notify('value');
  }

  private async _write(raw: number): Promise<void> {
    const previous = this._raw;
    this._raw = raw;
    let succeeded = true;
    try {
      await this._service.setBrightness(this._description.selector, raw);
    } catch (e) {
      succeeded = false;
      if (this._raw === raw) this._raw = previous;
      this._warn('Failed to set the brightness', e);
    }

    this._writeSpacing.schedule(WRITE_SPACING_MS, () => {
      const next = this._writes.finishWrite(succeeded);
      if (next !== null) void this._write(next);
      // The display may have changed all the same, or stopped at another brightness.
      else if (!succeeded) void this.read(this._ownReadings);
    });
  }

  private _warn(problem: string, error: unknown): void {
    logger.warn(`${problem} of ${this._description.display.modelName}: ${error}`, {
      prefix: 'ExternalBrightness',
    });
  }
}
