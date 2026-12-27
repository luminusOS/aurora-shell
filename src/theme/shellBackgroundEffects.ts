import type Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { OsdWindow } from 'resource:///org/gnome/shell/ui/osdWindow.js';
import { PopupMenu } from 'resource:///org/gnome/shell/ui/popupMenu.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { Module } from '~/module.ts';
import { Material } from '~/theme/material/material.ts';
import { WindowBlur } from '~/theme/material/windowBlur.ts';

/** Passes the children to `callback`, including those that the parent gets later. */
function watchChildren(
  scope: LifecycleScope,
  parent: Clutter.Actor,
  callback: (child: Clutter.Actor) => void,
): void {
  scope.connect(parent, 'child-added', (_parent: Clutter.Actor, child: Clutter.Actor) =>
    callback(child),
  );
  for (const child of parent.get_children()) callback(child);
}

/** Puts glass behind everything but the dock, which does it by itself. */
export class ShellBackgroundEffects extends Module {
  override enable(): void {
    const material = new Material(this.scope, this.context.settings);

    material.add('window', new WindowBlur());
    material.attach('panel', Main.layoutManager.panelBox, Main.panel);
    watchChildren(this.scope, Main.uiGroup, (child) => {
      const { _delegate: owner } = child as { _delegate?: unknown };
      if (child instanceof OsdWindow) material.attach('notification', child._hbox, child._hbox);
      else if (owner instanceof PopupMenu) material.attach('menu', owner._boxPointer, owner.box);
      // The clipboard history opens in a panel that looks like a menu.
      else if (child instanceof St.Widget && child.has_style_class_name('popup-menu-content'))
        material.attach('menu', child, child);
    });
    watchChildren(this.scope, Main.messageTray._bannerBin, (child) => {
      if (child instanceof St.Widget) material.attach('notification', child, child);
    });
  }

  override disable(): void {
    this.scope.dispose();
  }
}
