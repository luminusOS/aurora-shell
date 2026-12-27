import GObject from 'gi://GObject';
import type { SettingsManager } from './settings.ts';
import type { DeviceService } from '~/device/device.ts';

/** Signals between the modules. */
export class AuroraSignals extends GObject.Object {
  static {
    GObject.registerClass({ Signals: { 'icons-woven': {} } }, this);
  }

  declare emit: GObject.SignalMethods<
    this,
    GObject.Object['$signals'] & { 'icons-woven': () => void }
  >['emit'];
}

export interface ExtensionContext {
  readonly uuid: string;
  readonly path: string;
  readonly settings: SettingsManager;
  readonly signals: AuroraSignals;
  readonly device: DeviceService;
}

export class DefaultExtensionContext implements ExtensionContext {
  public readonly signals = new AuroraSignals();

  constructor(
    public readonly uuid: string,
    public readonly path: string,
    public readonly settings: SettingsManager,
    public readonly device: DeviceService,
  ) {}
}
