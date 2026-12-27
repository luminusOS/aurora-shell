import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { Module } from '~/module.ts';
import { action } from './protocol.ts';

/** Replaces the weather that the Shell knows, which the Weather Clock follows. */
export class WeatherClockDevTool {
  readonly key = 'weather-clock';
  readonly title = 'Weather Clock';

  private readonly _client: any = Main.panel.statusArea.dateMenu?._weatherItem?._weatherClient;
  private _preview = 'No fake weather';

  constructor(private readonly _getModule: (key: string) => Module | null) {}

  describe() {
    const isDisabled = !this._getModule('weather-clock');
    return {
      details: [isDisabled ? 'Weather Clock disabled' : this._preview],
      actions: [
        action('showSunny', 'Sunny', () => this.showWeather('weather-clear', 24), isDisabled),
        action('showRain', 'Rain', () => this.showWeather('weather-showers', 18), isDisabled),
        action('showUnavailable', 'Unavailable', () => this.showUnavailable(), isDisabled),
        action('clearWeather', 'Clear Fake', () => this.clearWeather(), isDisabled),
      ],
    };
  }

  destroy(): void {
    this.clearWeather();
  }

  showWeather(name: string, temperature: number): void {
    this.clearWeather();
    const { info } = this._client;
    this._replace('info', {
      location: info.location,
      is_valid: () => true,
      network_error: () => false,
      get_forecast_list: () => [],
      get_symbolic_icon_name: () => `${name}-symbolic`,
      get_value_temp: () => [true, temperature],
    });
    this._replace('available', true);
    this._show(`${temperature}°`);
  }

  showUnavailable(): void {
    this.clearWeather();
    this._replace('available', false);
    this._show('Unavailable');
  }

  clearWeather(): void {
    delete this._client.info;
    delete this._client.available;
    this._show('No fake weather');
  }

  private _replace(property: string, value: unknown): void {
    Object.defineProperty(this._client, property, { configurable: true, value });
  }

  private _show(preview: string): void {
    this._preview = preview;
    this._client.emit('changed');
  }
}
