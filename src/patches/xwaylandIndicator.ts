import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as AltTab from 'resource:///org/gnome/shell/ui/altTab.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { overrideMethod } from '~/core/overrideMethod.ts';
import { Module } from '~/module.ts';
import { createIcon } from '~/shared/icons.ts';

/** Marks the applications and windows that run on Xwayland in the Alt+Tab popups. */
export class XwaylandIndicator extends Module {
  override enable(): void {
    markSwitcherItems(this.scope, AltTab.AppSwitcherPopup.prototype, (list) =>
      list.icons.map(({ app }: any) => app.get_windows().some(isXwaylandWindow)),
    );
    markSwitcherItems(this.scope, AltTab.WindowSwitcherPopup.prototype, (list) =>
      list.windows.map(isXwaylandWindow),
    );
  }

  override disable(): void {
    this.scope.dispose();
  }
}

function isXwaylandWindow(window: Meta.Window): boolean {
  return window.get_client_type() === Meta.WindowClientType.X11;
}

function markSwitcherItems(
  scope: LifecycleScope,
  popupPrototype: object,
  findMarked: (switcherList: any) => boolean[],
): void {
  overrideMethod(
    scope,
    popupPrototype,
    '_init',
    (original) =>
      function (...args) {
        original.apply(this, args);
        for (const [index, marked] of findMarked(this._switcherList).entries()) {
          if (marked) addBadge(this._switcherList._items[index]);
        }
      },
  );
}

function addBadge(item: St.Button): void {
  const icon = item.child;
  const content = new St.Widget({ layout_manager: new Clutter.BinLayout() });
  item.child = content;
  content.add_child(icon);
  content.add_child(
    createIcon('window-x11-symbolic', {
      icon_size: 32,
      style_class: 'xwayland-indicator-badge',
      x_expand: true,
      y_expand: true,
      x_align: Clutter.ActorAlign.START,
      y_align: Clutter.ActorAlign.START,
    }),
  );
}
