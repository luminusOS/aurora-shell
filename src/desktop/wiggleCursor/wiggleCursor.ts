import Clutter from 'gi://Clutter';
import type Cogl from 'gi://Cogl';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { Module } from '~/module.ts';
import { logger } from '~/core/logger.ts';
import { createManagedTimeout } from '~/core/mainLoop.ts';
import { KEEP_SHAKE, ShakeDetector } from './shakeDetector.ts';
import { VectorCursorSource, type VectorCursor } from './vectorCursor.ts';

const MAGNIFICATION = 5;
// How long the cursor stays large after the last back-and-forth of the shake.
const SETTLE_MS = 350;
const TRANSITION_MS = 180;
const BUTTON_MASK =
  Clutter.ModifierType.BUTTON1_MASK |
  Clutter.ModifierType.BUTTON2_MASK |
  Clutter.ModifierType.BUTTON3_MASK;

// The tracker announces every change of the cursor image, including in-place texture updates, so an
// image is only valid for the revision it was made in.
type CursorImageRequest = { revision: number };
// A null cursor means no theme shape matches this cursor, as with one an application supplies.
type CursorImage = CursorImageRequest & { cursor: VectorCursor | null };

/**
 * Enlarges the pointer while the mouse is shaken and shrinks it shortly after. The Shell cannot
 * magnify its own pointer, so the module hides it and draws the theme's SVG cursor in an overlay.
 */
export class WiggleCursor extends Module {
  private readonly _startDetector = new ShakeDetector();
  private readonly _keepDetector = new ShakeDetector(KEEP_SHAKE);
  private readonly _tracker = global.backend.get_cursor_tracker();
  private readonly _seat = global.stage.context.get_backend().get_default_seat();
  private readonly _hold = createManagedTimeout(this.scope);
  private readonly _vectorCursors = new VectorCursorSource();
  private readonly _overlay = new Clutter.Actor({ name: 'aurora-wiggle-cursor', visible: false });
  private readonly _sprite = new Clutter.Actor();
  private _imageRequest: CursorImageRequest | null = null;
  private _image: CursorImage | null = null;
  private _cursorRevision = 0;
  private _cursorInhibited = false;
  private _shrinking = false;

  override enable(): void {
    this._sprite.set_content_scaling_filters(
      Clutter.ScalingFilter.TRILINEAR,
      Clutter.ScalingFilter.LINEAR,
    );
    this._overlay.add_child(this._sprite);
    Main.uiGroup.add_child(this._overlay);
    this.scope.onDispose(() => {
      this._imageRequest = null;
      this._restore();
      this._overlay.destroy();
    });

    const restore = (): void => this._restore();
    this.scope.connect(this._tracker, 'position-invalidated', () => this._onMotion());
    this.scope.connect(this._tracker, 'cursor-changed', () => this._onCursorChanged());
    this.scope.connect(Main.sessionMode, 'updated', restore);
    this.scope.connect(St.Settings.get(), 'notify::magnifier-active', restore);
    this.scope.connect(Main.layoutManager, 'monitors-changed', restore);
  }

  override disable(): void {
    this.scope.dispose();
  }

  private _onMotion(): void {
    if (this._isEnlargementBlocked()) {
      if (this._cursorInhibited) this._restore();
      return;
    }
    if (!this._cursorInhibited && !this._tracker.get_pointer_visible()) {
      this._resetDetectors();
      return;
    }

    const [position, modifiers] = this._tracker.get_pointer();
    if (!position) return;

    this._overlay.set_position(position.x, position.y);

    // Dragging a slider or a selection back and forth is not a lost pointer.
    if (modifiers !== null && (modifiers & BUTTON_MASK) !== 0) {
      this._resetDetectors();
      return;
    }

    // Both see every sample, so the keep detector already holds the strokes that started this shake
    // and the cursor does not shrink right after growing.
    const now = GLib.get_monotonic_time() / 1000;
    const shaken = this._startDetector.update(position.x, position.y, now);
    const stillShaking = this._keepDetector.update(position.x, position.y, now);

    if (this._cursorInhibited ? stillShaking : shaken) this._enlarge();
  }

  private _onCursorChanged(): void {
    this._cursorRevision++;
    if (!this._cursorInhibited) return;

    const texture = this._tracker.get_sprite();
    if (texture) void this._loadImage(texture, false);
    else this._restore();
  }

  private _enlarge(): void {
    const needsGrowing = !this._cursorInhibited || this._shrinking;
    if (!this._cursorInhibited) {
      const texture = this._tracker.get_sprite();
      if (!texture) return;

      const image = this._currentImage();
      if (!image) {
        void this._loadImage(texture, true);
        return;
      }
      if (!image.cursor) return;

      this._showCursor(image.cursor);

      // The tracker only exposes the cursor while the seat's unfocus is inhibited, which hiding the
      // pointer lifts, so hold our own inhibition for the image and hotspot reads that follow.
      this._seat.inhibit_unfocus();
      this._cursorInhibited = true;
      this._tracker.inhibit_cursor_visibility();
      Main.uiGroup.set_child_above_sibling(this._overlay, null);
      this._overlay.show();
    }

    if (needsGrowing) {
      this._shrinking = false;
      this._overlay.remove_all_transitions();
      this._overlay.ease({
        scale_x: MAGNIFICATION,
        scale_y: MAGNIFICATION,
        duration: TRANSITION_MS,
        mode: Clutter.AnimationMode.EASE_IN_OUT_CUBIC,
      });
    }

    this._hold.schedule(SETTLE_MS, () => this._shrink());
  }

  private _shrink(): void {
    this._shrinking = true;
    this._overlay.ease({
      scale_x: 1,
      scale_y: 1,
      duration: TRANSITION_MS,
      mode: Clutter.AnimationMode.EASE_IN_OUT_CUBIC,
      onComplete: () => this._restore(),
    });
  }

  private _isEnlargementBlocked(): boolean {
    return Main.sessionMode.isLocked || St.Settings.get().magnifier_active;
  }

  private _currentImage(): CursorImage | null {
    return this._image && this._image.revision === this._cursorRevision ? this._image : null;
  }

  private async _loadImage(texture: Cogl.Texture, enlargeWhenReady: boolean): Promise<void> {
    const request: CursorImageRequest = { revision: this._cursorRevision };
    this._imageRequest = request;
    const native = {
      texture,
      hotspot: this._tracker.get_hot(),
      monitorScale: global.display.get_monitor_scale(global.display.get_current_monitor()),
    };
    const isCurrent = (): boolean =>
      this._imageRequest === request && request.revision === this._cursorRevision;

    let cursor: VectorCursor | null = null;
    try {
      cursor = await this._vectorCursors.createCursor(native, MAGNIFICATION, isCurrent);
    } catch (error) {
      logger.warn('Could not draw the enlarged cursor', { prefix: 'WiggleCursor' }, error);
    }
    if (!isCurrent()) return;

    this._imageRequest = null;
    this._image = { ...request, cursor };

    if (this._cursorInhibited) {
      if (cursor) this._showCursor(cursor);
      else this._restore();
    } else if (enlargeWhenReady && cursor && !this._isEnlargementBlocked()) {
      this._enlarge();
    }
  }

  private _showCursor({ content, geometry }: VectorCursor): void {
    this._sprite.content = content;
    this._sprite.set_size(geometry.width, geometry.height);
    this._sprite.set_position(-geometry.hotspotX, -geometry.hotspotY);
  }

  private _resetDetectors(): void {
    this._startDetector.reset();
    this._keepDetector.reset();
  }

  private _restore(): void {
    this._hold.clear();
    this._resetDetectors();
    this._shrinking = false;
    this._overlay.remove_all_transitions();
    this._overlay.hide();
    this._overlay.set_scale(1, 1);
    this._sprite.set_content(null);

    if (this._cursorInhibited) {
      this._cursorInhibited = false;
      this._tracker.uninhibit_cursor_visibility();
      this._seat.uninhibit_unfocus();
    }
  }
}
