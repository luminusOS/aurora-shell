import Gio from 'gi://Gio';

import type { LifecycleScope } from './lifecycleScope.ts';

export interface SettingsManager {
  getBoolean(key: string): boolean;
  setBoolean(key: string, value: boolean): void;
  getString(key: string): string;
  setString(key: string, value: string): void;
  getStrv(key: string): string[];
  getInt(key: string): number;
  setInt(key: string, value: number): void;
  connect(signal: keyof Gio.Settings.SignalSignatures, callback: () => void): number;
  disconnect(id: number): void;
  getSchema(schemaId: string): SettingsManager;
  /** For the few functions of the Shell that take settings, as those for shortcuts. */
  getRawSettings(): Gio.Settings;
}

export class GSettingsManager implements SettingsManager {
  constructor(private settings: Gio.Settings) {}

  getBoolean(key: string): boolean {
    return this.settings.get_boolean(key);
  }

  setBoolean(key: string, value: boolean): void {
    this.settings.set_boolean(key, value);
  }

  getString(key: string): string {
    return this.settings.get_string(key);
  }

  setString(key: string, value: string): void {
    this.settings.set_string(key, value);
  }

  getStrv(key: string): string[] {
    return this.settings.get_strv(key);
  }

  getInt(key: string): number {
    return this.settings.get_int(key);
  }

  setInt(key: string, value: number): void {
    this.settings.set_int(key, value);
  }

  connect(signal: keyof Gio.Settings.SignalSignatures, callback: () => void): number {
    return this.settings.connect(signal, callback);
  }

  disconnect(id: number): void {
    this.settings.disconnect(id);
  }

  getSchema(schemaId: string): SettingsManager {
    return new GSettingsManager(new Gio.Settings({ schema_id: schemaId }));
  }

  getRawSettings(): Gio.Settings {
    return this.settings;
  }
}

/** Calls `callback` now and whenever one of the settings changes. */
export function followSettings(
  scope: LifecycleScope,
  settings: SettingsManager,
  keys: readonly string[],
  callback: () => void,
): void {
  for (const key of keys) scope.connect(settings, `changed::${key}`, callback);
  callback();
}
