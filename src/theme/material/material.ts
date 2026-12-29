import type Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import type { SettingsManager } from '~/core/settings.ts';
import { MaterialBackdrop } from '~/theme/material/materialBackdrop.ts';
import { createGlassPipelines } from '~/theme/material/materialBackdropPaint.internal.ts';
import {
  getMaterialLook,
  type MaterialLook,
  type MaterialStyle,
} from '~/theme/material/materialSpec.internal.ts';

export type MaterialArea =
  | 'panel'
  | 'dock'
  | 'menu'
  | 'notification'
  | 'switcher'
  | 'overview'
  | 'window';

type Surface = { setLook(look: MaterialLook | null): void };
type SurfaceState = { area: MaterialArea; look: MaterialLook | null };

const SETTINGS = 'shell-background-effects';

/** Least tint without the blur, which saving power turns off. */
const MIN_PLAIN_OPACITY = 0.76;

/** The same where there is text to read, which would mix with that of the windows behind it. */
const MIN_PLAIN_TEXT_OPACITY = 0.95;
const TEXT_AREAS: MaterialArea[] = ['menu', 'notification', 'switcher'];

/** Gives glass to the surfaces of each area, as the settings, contrast and power profile allow. */
export class Material {
  private readonly _surfaces = new Map<Surface, SurfaceState>();
  private readonly _glasses = new Map<Clutter.Actor, MaterialBackdrop>();
  private readonly _pipelines = createGlassPipelines(
    global.stage.context.get_backend().get_cogl_context(),
  );
  private readonly _power = Gio.PowerProfileMonitor.dup_default();
  private readonly _accessibility = St.Settings.get();

  constructor(
    scope: LifecycleScope,
    private readonly _settings: SettingsManager,
  ) {
    const sync = (): void => this._sync();
    scope.connect(_settings, 'changed', sync);
    scope.connect(this._power, 'notify::power-saver-enabled', sync);
    scope.connect(this._accessibility, 'notify::high-contrast', sync);
    scope.connect(Main.uiGroup, 'notify::opacity', sync);
    scope.onDispose(() => {
      for (const surface of this._surfaces.keys()) surface.setLook(null);
      for (const glass of this._glasses.values()) glass.destroy();
    });
  }

  /** Gives the surface its look now and after each change, or null when it has to be plain. */
  add(area: MaterialArea, surface: Surface): void {
    const look = this._getLook(area);
    this._surfaces.set(surface, { area, look });
    surface.setLook(look);
  }

  /** Puts glass below `target`, shaped like the background of `shape`, for as long as it lives. */
  attach(area: MaterialArea, target: Clutter.Actor, shape: St.Widget): void {
    if (this._glasses.has(target)) return;

    const glass = new MaterialBackdrop(this._pipelines, target, shape);
    glass.connect('destroy', () => {
      this._glasses.delete(target);
      this._surfaces.delete(glass);
    });
    this._glasses.set(target, glass);
    this.add(area, glass);
  }

  private _sync(): void {
    for (const [surface, state] of this._surfaces) {
      const look = this._getLook(state.area);
      const { radius, tintOpacity } = state.look || {};
      if (look?.radius === radius && look?.tintOpacity === tintOpacity) continue;

      state.look = look;
      surface.setLook(look);
    }
  }

  private _getLook(area: MaterialArea): MaterialLook | null {
    if (
      this._accessibility.high_contrast ||
      // The zoom of the Shell hides the original and shows a clone, which nothing can copy.
      Main.uiGroup.opacity === 0 ||
      !this._settings.getBoolean(`module-${SETTINGS}`) ||
      !this._settings.getBoolean(`${SETTINGS}-${area}`)
    ) {
      return null;
    }

    const look = getMaterialLook(this._settings.getString(`${SETTINGS}-style`) as MaterialStyle, {
      thickness: this._settings.getInt(`${SETTINGS}-thickness`),
      opacity: this._settings.getInt(`${SETTINGS}-opacity`) / 100,
    });
    if (!this._power.power_saver_enabled) return look;

    const minimum = TEXT_AREAS.includes(area) ? MIN_PLAIN_TEXT_OPACITY : MIN_PLAIN_OPACITY;
    return { radius: 0, tintOpacity: Math.max(look.tintOpacity, minimum) };
  }
}
