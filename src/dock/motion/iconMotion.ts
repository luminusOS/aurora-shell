import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import St from 'gi://St';
import type { BaseIcon } from 'resource:///org/gnome/shell/ui/iconGrid.js';

import { EDGE_PIVOTS } from '~/dock/dashLayout.ts';
import type { DockPosition } from '~/dock/dockOptions.ts';

import type { MotionRecipe } from './catalog.ts';

// Leaving takes longer, to look calm when the pointer goes past many icons.
const LEAVE_FACTOR = 1.15;
const TEXTURE_SCALE = 2;

/** A button of the dash. Those of applications have an icon, and the others have it in a delegate. */
export type DashButton = St.Button & {
  app?: Shell.App;
  icon?: BaseIcon;
  _delegate?: { icon?: BaseIcon };
};

/** Animates the icon of a button under the pointer. */
export class IconMotion {
  private readonly _bin: St.Bin;
  private _pressed = false;

  constructor(
    private readonly _button: DashButton,
    private readonly _icon: BaseIcon,
    private readonly _position: DockPosition,
    private readonly _getRecipe: () => MotionRecipe,
  ) {
    this._bin = _icon._iconBin;
    this._bin.set_pivot_point(...EDGE_PIVOTS[_position]);
    this._bin.connectObject('notify::child', () => this._syncTexture(), this);
    _button.connectObject(
      'notify::hover',
      () => this._handleHover(),
      'notify::pressed',
      () => this._handlePress(),
      this,
    );
    this._syncTexture();
    if (_button.hover) this._handleHover();
  }

  destroy(): void {
    this._button.disconnectObject(this);
    this._bin.disconnectObject(this);
    this._bin.remove_all_transitions();
    this._bin.set({ scale_x: 1, scale_y: 1, opacity: 255 });
    this._icon.update();
  }

  private _handleHover(): void {
    const { duration } = this._getRecipe();
    this._pressed = false;
    this._animate(this._button.hover ? duration : duration * LEAVE_FACTOR);
  }

  private _handlePress(): void {
    const { press } = this._getRecipe();
    const { app, pressed } = this._button;
    const gesture = this._button.get_action('StButton click gesture') as Clutter.PressGesture;
    const isLaunch = !app || app.state === Shell.AppState.STOPPED;
    this._pressed =
      pressed &&
      gesture.get_button() === Clutter.BUTTON_PRIMARY &&
      (isLaunch || !press.launchesOnly);
    this._animate(press.duration);
  }

  private _animate(duration: number): void {
    const { scale, press, mode } = this._getRecipe();
    const isAnimated = St.Settings.get().enable_animations;
    const isPressed = isAnimated && this._pressed;
    const length = isAnimated && this._button.hover ? scale : 1;
    const depth = isPressed ? length * press.scale : length;
    const isVertical = this._position === 'bottom';
    this._bin.ease({
      scale_x: isVertical ? length : depth,
      scale_y: isVertical ? depth : length,
      opacity: isPressed ? press.opacity : 255,
      duration,
      mode,
    });
  }

  /** Loads the icon larger than it shows, to keep it sharp while it grows. */
  private _syncTexture(): void {
    const { child } = this._bin;
    if (!(child instanceof St.Icon)) return;

    const { iconSize } = this._icon;
    const size = iconSize * St.ThemeContext.get_for_stage(global.stage).scale_factor;
    child.icon_size = iconSize * TEXTURE_SCALE;
    child.set_size(size, size);
  }
}
