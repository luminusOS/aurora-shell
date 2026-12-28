import type Clutter from 'gi://Clutter';
import type Cogl from 'gi://Cogl';
import Mtk from 'gi://Mtk';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

/**
 * Decides when a region of the screen may be copied from the framebuffer.
 *
 * Mutter repaints only what changed, so most of the framebuffer still shows the previous frame,
 * including the glass itself. A copy is safe only in a frame that repaints the whole region, which
 * this class asks for and then grants once.
 */
export class MaterialCaptureRequest {
  /** Whether the current frame repaints the region of any glass. */
  private static _isRepainting = false;

  private _view: Clutter.StageView | null = null;
  private _region: Mtk.Rectangle | null = null;
  private _pending = false;
  private _granted = false;
  /** View whose current frame still accepts damage. */
  private _openView: Clutter.StageView | null = null;

  constructor() {
    global.stage.connectObject(
      'before-update',
      (_stage: Clutter.Stage, view: Clutter.StageView) => {
        this._openView = view;
        this._damageRegion();
      },
      'prepare-frame',
      () => {
        this._openView = null;
      },
      'after-update',
      (_stage: Clutter.Stage, view: Clutter.StageView) => {
        MaterialCaptureRequest._isRepainting = false;
        if (view !== this._view || !this._granted) return;

        // Clutter does not paint transparent actors, so the request waits for a frame that does.
        this._granted = false;
        this._pending = true;
      },
      this,
    );
  }

  destroy(): void {
    global.stage.disconnectObject(this);
  }

  /** Moves the request, in stage coordinates. The region has to be inside the view. */
  setRegion(view: Clutter.StageView, region: Mtk.Rectangle): boolean {
    if (view === this._view && this._region?.equal(region)) return false;

    this._view = view;
    this._region = region;
    this._granted = false;
    this.invalidate();
    return true;
  }

  invalidate(): void {
    this._pending = true;
    this._damageRegion();
    if (this._pending) global.stage.schedule_update();
  }

  /** Asks for another copy because of what this frame paints, unless some glass made it do so. */
  invalidateAfterPaint(): void {
    if (!MaterialCaptureRequest._isRepainting) this.invalidate();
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

  private _damageRegion(): void {
    if (!this._pending || !this._region || this._openView !== this._view) return;

    this._pending = false;
    this._granted = true;
    MaterialCaptureRequest._isRepainting = true;
    // Not on the stage, because Clutter 51 transforms the clip of the stage itself twice.
    Main.uiGroup.queue_redraw_with_clip(this._region);
  }
}
