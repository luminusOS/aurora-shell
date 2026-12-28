import type Meta from 'gi://Meta';

import { Module } from '~/module.ts';
import { isPipTitle } from '~/patches/pipTitle.ts';
import { watchWindows } from '~/shared/watchWindows.ts';

interface OriginalState {
  above: boolean;
  sticky: boolean;
}

/**
 * Keeps Picture-in-Picture windows above the others and on every workspace. Mutter preserves their
 * monitor and frame geometry.
 */
export class PipOnTop extends Module {
  private readonly _pinnedWindows = new Map<Meta.Window, OriginalState>();

  override enable(): void {
    // Teardowns run in reverse order, so by then nothing pins them again.
    this.scope.onDispose(() => {
      for (const window of this._pinnedWindows.keys()) this._unpinWindow(window);
    });
    watchWindows(this.scope, (window, scope) => {
      let isClosing = false;
      const sync = () => {
        if (!isClosing) this._syncWindow(window);
      };
      scope.connect(window, 'notify::title', sync);
      scope.connect(window, 'notify::above', sync);
      scope.connect(window, 'notify::on-all-workspaces', sync);
      // Mutter takes a closing window off all workspaces, and aborts if it goes back to them.
      scope.connect(window, 'unmanaging', () => {
        isClosing = true;
        this._pinnedWindows.delete(window);
      });
      sync();
    });
  }

  override disable(): void {
    this.scope.dispose();
  }

  private _syncWindow(window: Meta.Window): void {
    if (!isPipTitle(window.get_title())) {
      this._unpinWindow(window);
      return;
    }

    if (!this._pinnedWindows.has(window)) {
      this._pinnedWindows.set(window, {
        above: window.is_above(),
        sticky: window.is_on_all_workspaces(),
      });
    }
    if (!window.is_above()) window.make_above();
    if (!window.is_on_all_workspaces()) window.stick();
  }

  private _unpinWindow(window: Meta.Window): void {
    const original = this._pinnedWindows.get(window);
    if (!original) return;

    this._pinnedWindows.delete(window);
    if (!original.sticky) window.unstick();
    if (!original.above && window.is_above()) window.unmake_above();
  }
}
