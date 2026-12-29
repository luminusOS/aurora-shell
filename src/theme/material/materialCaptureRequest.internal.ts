import type Clutter from 'gi://Clutter';
import type Cogl from 'gi://Cogl';
import Mtk from 'gi://Mtk';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';

/**
 * Decides when a region of the screen may be copied from the framebuffer.
 *
 * Mutter repaints only what changed, so most of the framebuffer still shows the previous frame,
 * including the glass itself. A copy is safe only in a frame that repaints the whole region, which
 * this class asks for and then grants once.
 */
export class MaterialCaptureRequest {
  private static readonly _all = new Set<MaterialCaptureRequest>();

  private _view: Clutter.StageView | null = null;
  private _region: Mtk.Rectangle | null = null;
  private _pending = false;
  private _granted = false;
  /** Whether the region was repainted without the glass, or not straight to the monitor. */
  private _missed = false;
  /** Whether something changed, maybe outside the region. */
  private _suspicious = false;
  /** Whether the current frame accepts no more damage. */
  private _isPainting = false;

  constructor(scope: LifecycleScope) {
    MaterialCaptureRequest._all.add(this);
    scope.onDispose(() => {
      MaterialCaptureRequest._all.delete(this);
      global.stage.disconnectObject(this);
    });
    global.stage.connectObject(
      'before-update',
      (_stage: Clutter.Stage, view: Clutter.StageView) => {
        if (this._pending && view === this._view) this.invalidate();
      },
      'prepare-frame',
      () => {
        this._isPainting = true;
      },
      'paint-view',
      (_stage: Clutter.Stage, view: Clutter.StageView, clip: Mtk.Region | null) =>
        this._inspect(view, clip),
      'after-update',
      (_stage: Clutter.Stage, view: Clutter.StageView) => {
        this._isPainting = false;
        if (view !== this._view || !this._granted) return;

        // Clutter skips transparent actors, and an effect or a clone paints them somewhere else.
        // Asking in every frame until that ends would never let the Shell rest.
        this._granted = false;
        this._missed = true;
      },
      this,
    );
  }

  /** Follows the glass, in stage coordinates. The region has to be inside the view. */
  setRegion(view: Clutter.StageView, region: Mtk.Rectangle): boolean {
    const isSame = view === this._view && this._region?.equal(region);
    if (isSame && !this._missed) return false;

    this._view = view;
    this._region = region;
    this._granted = false;
    this.invalidate();
    return true;
  }

  invalidate(): void {
    this._pending = this._isPainting;
    if (this._isPainting) global.stage.schedule_update();
    if (this._isPainting || this._granted || !this._view || !this._region) return;

    this._granted = true;
    this._missed = false;
    // Not on the stage, because Clutter 51 transforms the clip of the stage itself twice.
    Main.uiGroup.queue_redraw_with_clip(this._region);
  }

  /** Asks for a copy if it turns out that the next frame repaints something in the region. */
  invalidateIfRepainted(): void {
    this._suspicious = true;
  }

  /** Returns the pixels of the framebuffer to copy, if this paint may read them. */
  take(framebuffer: Cogl.Framebuffer): { view: Clutter.StageView; area: Mtk.Rectangle } | null {
    if (!this._granted || !this._view || !this._region) return null;
    if (framebuffer !== this._view.get_framebuffer()) return null;

    this._granted = false;

    const { layout } = this._view;
    const scale = this._view.get_scale();
    const x = Math.floor((this._region.x - layout.x) * scale);
    const y = Math.floor((this._region.y - layout.y) * scale);
    const right = Math.ceil((this._region.x + this._region.width - layout.x) * scale);
    const bottom = Math.ceil((this._region.y + this._region.height - layout.y) * scale);
    const width = Math.min(right, framebuffer.get_width()) - x;
    const height = Math.min(bottom, framebuffer.get_height()) - y;
    return { view: this._view, area: Mtk.Rectangle.new(x, y, width, height) };
  }

  private _inspect(view: Clutter.StageView, clip: Mtk.Region | null): void {
    if (view !== this._view || !this._region) return;

    // Clones show the windows in the overview and in a swipe between workspaces. Nothing tells when
    // those change, nor when the colors of the overview do.
    const hasClones = Main.overview.visible || Main.wm._workspaceAnimation._switchData !== null;
    const isSuspicious = this._suspicious || hasClones;
    this._suspicious = false;
    if (!isSuspicious || this._granted) return;

    const { IN, PART } = Mtk.RegionOverlap;
    const repainted = clip ? clip.contains_rectangle(this._region) : IN;
    if (repainted === IN) this._granted = true;
    if (repainted !== PART) return;

    // There, each glass takes the copy of another one for a change behind it. Taking turns, they
    // could keep the Shell awake, so all of them make their copies in the same frame.
    for (const request of hasClones ? MaterialCaptureRequest._all : [this])
      if (request._view === view) request.invalidate();
  }
}
