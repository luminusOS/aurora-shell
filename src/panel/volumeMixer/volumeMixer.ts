import St from 'gi://St';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import type { QuickSlider } from 'resource:///org/gnome/shell/ui/quickSettings.js';

import { Module } from '~/module.ts';
import { VolumeMixerPanel } from '~/panel/volumeMixer/mixerPanel.ts';
import { gettext as _ } from '~/shared/i18n.ts';
import { createIcon } from '~/shared/icons.ts';
import { attachToQuickSettings } from '~/shared/quickSettings.ts';

const ALWAYS_SHOW_KEY = 'volume-mixer-always-show';

type OutputSlider = QuickSlider & { _deviceSection: PopupMenu.PopupMenuSection };

/** Adds a button to the volume slider, which opens its menu with the applications. */
export class VolumeMixer extends Module {
  override enable(): void {
    attachToQuickSettings(this.scope, 'OutputStreamSlider', (slider: OutputSlider) =>
      this._attach(slider),
    );
  }

  override disable(): void {
    this.scope.dispose();
  }

  private _attach(slider: OutputSlider): void {
    const { menu, _deviceSection: devices } = slider;
    const applications = new PopupMenu.PopupMenuSection();
    this.scope.onDispose(() => applications.destroy());
    const panel = new VolumeMixerPanel();
    applications.box.add_child(panel);
    applications.box.hide();
    menu.addMenuItem(applications, 0);

    const button = new St.Button({
      child: createIcon('volume-mixer-symbolic'),
      style_class: 'icon-button flat',
      accessible_name: _('Volume Mixer'),
      can_focus: true,
      y_expand: true,
    });
    this.scope.onDispose(() => button.destroy());
    slider.child.add_child(button);

    const { icon_name: iconName } = menu._headerIcon;
    const { text: title } = menu._headerTitle;
    const showDevices = () => {
      applications.box.hide();
      devices.box.show();
      menu.setHeader(iconName!, title);
    };
    button.connect('clicked', () => {
      applications.box.show();
      devices.box.hide();
      menu.setHeader('audio-speakers-symbolic', _('Volume Mixer'));
      menu.open();
    });
    this.scope.connect(menu, 'menu-closed', showDevices);
    this.scope.onDispose(showDevices);

    const { settings } = this.context;
    const syncButton = () => {
      button.visible = settings.getBoolean(ALWAYS_SHOW_KEY) || !panel.isEmpty;
    };
    this.scope.connect(settings, `changed::${ALWAYS_SHOW_KEY}`, syncButton);
    this.scope.connect(panel, 'changed', syncButton);
    syncButton();
  }
}
