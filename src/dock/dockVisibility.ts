import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import type St from 'gi://St';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { createManagedTimeout } from '~/core/mainLoop.ts';
import type { AuroraDash } from '~/dock/dash.ts';
import { EDGE_PIVOTS } from '~/dock/dashLayout.ts';
import type { DockPosition } from '~/dock/dockOptions.ts';

const CHECK_INTERVAL = 100;
const ANIMATION_TIME = 200;
const EASE_DURATION_FACTOR = 0.8;
const HIDDEN_SCALE = 0.98;

/** Slides a dock in and out of its screen edge. It starts hidden. */
export class DockVisibility {
  private readonly _check;
  private _isShown = false;

  constructor(
    scope: LifecycleScope,
    private readonly _container: St.Bin,
    private readonly _dash: AuroraDash,
    private readonly _position: DockPosition,
  ) {
    this._check = createManagedTimeout(scope);
    _dash.set_pivot_point(...EDGE_PIVOTS[_position]);
    this.hide(false);
  }

  show(animate = true): void {
    this._check.clear();
    // The Shell hides the container on fullscreen monitors, whatever the dock last asked for.
    this._container.show();
    this._dash.show();
    if (this._isShown) return;

    this._isShown = true;
    this._slideIn(animate);
  }

  /**
   * Hides the dock as soon as nobody uses it.
   *
   * It looks again and again, because the end of its use may go unnoticed: crossing events get
   * lost when a client takes the pointer or changes its fullscreen state.
   */
  hideWhenUnused(): void {
    if (!this._isShown) return;

    // Below Clutter's redraw priority: under GC pressure each check may outlast the interval, and
    // at PRIORITY_DEFAULT they would then starve painting and freeze the whole screen.
    this._check.schedule(
      CHECK_INTERVAL,
      () => {
        if (this._dash.isInUse()) this.hideWhenUnused();
        else this.hide();
      },
      GLib.PRIORITY_DEFAULT_IDLE,
    );
  }

  hide(animate = true): void {
    this._check.clear();
    this._isShown = false;
    this._slideOut(animate);
  }

  /** Goes on with an animation that something else stopped. */
  resume(): void {
    if (this._isShown) this._slideIn(true);
    else this._slideOut(true);
  }

  private _slideIn(animate: boolean): void {
    const duration = animate ? ANIMATION_TIME : 0;
    this._dash.ease({
      opacity: 255,
      scale_x: 1,
      scale_y: 1,
      duration,
      mode: Clutter.AnimationMode.EASE_IN_CUBIC,
    });
    this._dash.ease({
      translation_x: 0,
      translation_y: 0,
      duration: duration * EASE_DURATION_FACTOR,
      mode: Clutter.AnimationMode.LINEAR,
    });
  }

  private _slideOut(animate: boolean): void {
    const duration = animate ? ANIMATION_TIME : 0;
    this._dash.ease({
      ...this._getHiddenTranslation(),
      duration,
      mode: Clutter.AnimationMode.LINEAR,
    });
    this._dash.ease({
      opacity: 0,
      scale_x: HIDDEN_SCALE,
      scale_y: HIDDEN_SCALE,
      duration: duration * EASE_DURATION_FACTOR,
      mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
      onComplete: () => {
        this._dash.hide();
        this._container.hide();
      },
    });
  }

  private _getHiddenTranslation(): { translation_x: number } | { translation_y: number } {
    const { width, height } = this._dash;
    switch (this._position) {
      case 'bottom':
        return { translation_y: height };
      case 'left':
        return { translation_x: -width };
      case 'right':
        return { translation_x: width };
    }
  }
}
