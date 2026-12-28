import Clutter from 'gi://Clutter';
import St from 'gi://St';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { createManagedTimeout, type ManagedTimeout } from '~/core/mainLoop.ts';
import { placeBesideClock, removeFromClock } from '~/shared/clockPill.ts';

const POSITION = 2;
const VISIBLE_MS = 8000;
const ANIMATION_MS = 260;
const OFFSET = 18;

/** Tells about an event beside the clock, for a moment. */
export class CalendarRemindersPill {
  private readonly _hideTimer: ManagedTimeout;
  private readonly _label = new St.Label({
    style_class: 'clock-label aurora-calendar-reminders-label',
    y_align: Clutter.ActorAlign.CENTER,
  });
  private readonly _widget = new St.BoxLayout({
    style_class: 'aurora-calendar-reminders-widget',
    y_align: Clutter.ActorAlign.CENTER,
    y_expand: true,
    visible: false,
  });

  constructor(scope: LifecycleScope) {
    this._hideTimer = createManagedTimeout(scope);
    this._widget.add_child(this._label);
    this._widget.add_child(
      new St.Icon({
        icon_name: 'x-office-calendar-symbolic',
        style_class: 'aurora-calendar-reminders-icon',
        y_align: Clutter.ActorAlign.CENTER,
      }),
    );
    placeBesideClock(this._widget, POSITION);
    scope.onDispose(() => removeFromClock(this._widget));
  }

  set text(text: string) {
    this._label.text = text;
  }

  show(): void {
    const width = this._measure();
    this._widget.set({ visible: true, width: 0, opacity: 0, translation_x: OFFSET });
    this._widget.ease({
      width,
      opacity: 255,
      translation_x: 0,
      duration: ANIMATION_MS,
      mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
      onComplete: () => this._widget.set_width(-1),
    });
    this._hideTimer.schedule(VISIBLE_MS, () => this._slideOut());
  }

  hide(): void {
    this._hideTimer.clear();
    this._widget.hide();
  }

  private _slideOut(): void {
    this._widget.width = this._measure();
    this._widget.ease({
      width: 0,
      opacity: 0,
      translation_x: OFFSET,
      duration: ANIMATION_MS,
      mode: Clutter.AnimationMode.EASE_IN_CUBIC,
      onComplete: () => this._widget.hide(),
    });
  }

  private _measure(): number {
    this._widget.width = -1;
    const [, width] = this._widget.get_preferred_width(-1);
    return Math.ceil(width);
  }
}
