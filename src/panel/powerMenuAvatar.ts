import AccountsService from 'gi://AccountsService';
import GLib from 'gi://GLib';
import type St from 'gi://St';
import { UserWidget } from 'resource:///org/gnome/shell/ui/userWidget.js';

import { Module } from '~/module.ts';
import { attachToQuickSettings } from '~/shared/quickSettings.ts';

type SystemItem = { menu: { box: St.BoxLayout; _header: St.Widget } };

/** Shows who is logged in instead of the title of the power menu. */
export class PowerMenuAvatar extends Module {
  override enable(): void {
    attachToQuickSettings(this.scope, 'SystemItem', ({ menu }: SystemItem) => {
      const { _header: header } = menu;
      const user = AccountsService.UserManager.get_default().get_user(GLib.get_user_name());
      const avatar: St.Widget = new (UserWidget as any)(user);
      avatar.add_style_class_name('aurora-power-menu-avatar');
      menu.box.insert_child_above(avatar, header);
      header.hide();
      this.scope.onDispose(() => {
        header.show();
        avatar.destroy();
      });
    });
  }

  override disable(): void {
    this.scope.dispose();
  }
}
