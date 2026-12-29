import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import { Module } from '~/module.ts';
import { destroyPanelButton } from '~/shared/ui/panelButton.ts';

/** Tells in the panel which lock keys are on. */
export class LockKeyIndicators extends Module {
  override enable(): void {
    const keymap = global.stage.context.get_backend().get_default_seat().get_keymap();
    const button = new PanelMenu.Button(0, 'Aurora Lock Key Indicators');
    this.scope.onDispose(() => destroyPanelButton(button));
    button.add_style_class_name('aurora-lock-key-indicators');

    const box = new St.BoxLayout({
      style_class: 'aurora-lock-key-indicators-box',
      y_align: Clutter.ActorAlign.CENTER,
    });
    const caps = createLabel('CAPS');
    const num = createLabel('NUM');
    box.add_child(caps);
    box.add_child(num);
    button.add_child(box);

    const sync = (): void => {
      caps.visible = keymap.get_caps_lock_state();
      num.visible = keymap.get_num_lock_state();
      button.visible = caps.visible || num.visible;
    };
    this.scope.connect(keymap, 'state-changed', sync);
    sync();
    Main.panel.addToStatusArea('aurora-lock-key-indicators', button, 0, 'right');
  }

  override disable(): void {
    this.scope.dispose();
  }
}

function createLabel(text: string): St.Label {
  const label = new St.Label({
    text,
    style_class: 'aurora-lock-key-indicator',
    y_align: Clutter.ActorAlign.CENTER,
  });
  label.clutter_text.y_align = Clutter.ActorAlign.CENTER;
  return label;
}
