import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import { gettext as _ } from '~/shared/i18n.ts';

const ACTIVATION_KEYS = [Clutter.KEY_Return, Clutter.KEY_KP_Enter, Clutter.KEY_space];

/** A button of the top bar that stays beside Quick Settings. */
export class ClipboardIndicator extends PanelMenu.Button {
  static {
    GObject.registerClass(this);
  }

  constructor(activate: (indicator: ClipboardIndicator) => void) {
    super(0, _('Clipboard History'), true);
    this.accessible_role = Atk.Role.PUSH_BUTTON;
    this.add_child(
      new St.Icon({ icon_name: 'edit-paste-symbolic', style_class: 'system-status-icon' }),
    );

    // The Shell turns off its own gesture in the buttons that have no menu.
    const click = new Clutter.ClickGesture({ recognize_on_press: true });
    click.connect('recognize', () => activate(this));
    this.add_action(click);

    const keys = new Clutter.KeyController();
    keys.connect('key-press', () => {
      const [, key] = keys.get_key();
      if (!ACTIVATION_KEYS.includes(key)) return Clutter.EVENT_PROPAGATE;

      activate(this);
      return Clutter.EVENT_STOP;
    });
    this.add_action(keys);

    Main.panel.addToStatusArea('aurora-clipboard-history', this);
    this._stayBesideQuickSettings();
  }

  private _stayBesideQuickSettings(): void {
    const { container } = Main.panel.statusArea.quickSettings!;
    const box = container.get_parent()!;
    const move = () => box.set_child_below_sibling(this.container, container);
    move();
    box.connectObject('child-added', move, this);
  }
}
