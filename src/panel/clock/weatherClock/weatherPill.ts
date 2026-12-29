import Clutter from 'gi://Clutter';
import GWeather from 'gi://GWeather';
import St from 'gi://St';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import type { SettingsManager } from '~/core/settings.ts';
import { placeBesideClock, removeFromClock } from '~/shared/clockPill.ts';

const AFTER_CLOCK_KEY = 'weather-clock-after-clock';

/** Shows the weather beside the clock. */
export class WeatherPill {
  private readonly _icon = new St.Icon({
    style_class: 'system-status-icon aurora-weather-clock-icon',
    y_align: Clutter.ActorAlign.CENTER,
  });
  private readonly _label = new St.Label({
    style_class: 'clock-label aurora-weather-clock-label',
    y_align: Clutter.ActorAlign.CENTER,
  });
  private readonly _widget = new St.BoxLayout({
    style_class: 'aurora-weather-clock-widget',
    y_align: Clutter.ActorAlign.CENTER,
    y_expand: true,
    visible: false,
  });

  constructor(scope: LifecycleScope, settings: SettingsManager) {
    this._widget.add_child(this._icon);
    this._widget.add_child(this._label);

    const place = () => this._place(settings.getBoolean(AFTER_CLOCK_KEY));
    place();
    scope.onDispose(() => removeFromClock(this._widget));
    scope.connect(settings, `changed::${AFTER_CLOCK_KEY}`, place);
  }

  set visible(visible: boolean) {
    this._widget.visible = visible;
  }

  /** Takes over the weather, if it is known. */
  update(info: GWeather.Info): boolean {
    // The unit that the user has set, or else the one of the locale.
    const [isKnown, temperature] = info.get_value_temp(GWeather.TemperatureUnit.DEFAULT);
    if (!isKnown) return false;

    this._icon.icon_name = info.get_symbolic_icon_name();
    this._label.text = `${Math.round(temperature)}°`;
    return true;
  }

  private _place(isAfterClock: boolean): void {
    if (isAfterClock) this._widget.add_style_class_name('weather-after-clock');
    else this._widget.remove_style_class_name('weather-after-clock');
    placeBesideClock(this._widget, isAfterClock ? 1 : -1);
  }
}
