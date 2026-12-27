import type Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { OsdWindow } from 'resource:///org/gnome/shell/ui/osdWindow.js';
import { PopupMenu } from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { SwitcherList, SwitcherPopup } from 'resource:///org/gnome/shell/ui/switcherPopup.js';

import { Module } from '~/module.ts';
import { Material } from '~/theme/material/material.ts';
import { OverviewBlur } from '~/theme/material/overviewBlur.ts';
import { WindowBlur } from '~/theme/material/windowBlur.ts';

/** Puts glass behind everything but the dock, which does it by itself. */
export class ShellBackgroundEffects extends Module {
  override enable(): void {
    const material = new Material(this.scope, this.context.settings);

    material.add('window', new WindowBlur());
    material.add('overview', new OverviewBlur());
    material.attach('panel', Main.layoutManager.panelBox, Main.panel);
    this._watchChildren(Main.uiGroup, (child) => {
      const { _delegate: owner } = child as { _delegate?: unknown };
      if (child instanceof OsdWindow) material.attach('notification', child._hbox, child._hbox);
      else if (owner instanceof PopupMenu) material.attach('menu', owner._boxPointer, owner.box);
      else if (child instanceof SwitcherPopup) {
        // Such as the one of Alt+Tab, which gets its lists after it opens.
        this._watchChildren(child, (list) => {
          if (list instanceof SwitcherList) material.attach('switcher', list, list);
        });
      }
      // The clipboard history opens in a panel that looks like a menu.
      else if (child instanceof St.Widget && child.has_style_class_name('popup-menu-content'))
        material.attach('menu', child, child);
    });
    this._watchChildren(Main.messageTray._bannerBin, (child) => {
      if (child instanceof St.Widget) material.attach('notification', child, child);
    });
  }

  override disable(): void {
    const switchers = Main.uiGroup.get_children().filter((child) => child instanceof SwitcherPopup);
    for (const parent of [Main.uiGroup, Main.messageTray._bannerBin, ...switchers])
      parent.disconnectObject(this);
    this.scope.dispose();
  }

  /**
   * Passes the children to `callback`, including those that the parent gets later. The Shell drops
   * the handler when the parent is destroyed.
   */
  private _watchChildren(parent: Clutter.Actor, callback: (child: Clutter.Actor) => void): void {
    parent.connectObject(
      'child-added',
      (_parent: Clutter.Actor, child: Clutter.Actor) => callback(child),
      this,
    );
    for (const child of parent.get_children()) callback(child);
  }
}
