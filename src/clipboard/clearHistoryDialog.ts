import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';

import { gettext as _ } from '~/shared/i18n.ts';

export class ClearHistoryDialog extends ModalDialog.ModalDialog {
  static {
    GObject.registerClass(this);
  }

  constructor(clear: () => void) {
    super({ styleClass: 'aurora-clipboard-clear-dialog' });
    this.contentLayout.add_child(
      new Dialog.MessageDialogContent({
        title: _('Clear History?'),
        description: _('Pinned items will be kept.'),
      }),
    );

    (this.buttonLayout.layout_manager as Clutter.BoxLayout).orientation =
      Clutter.Orientation.VERTICAL;
    const clearButton = this.addButton({
      label: _('Clear History'),
      action: () => {
        clear();
        this.close();
      },
    });
    clearButton.add_style_class_name('destructive-action');
    this.addButton({
      label: _('Cancel'),
      action: () => this.close(),
      key: Clutter.KEY_Escape,
      default: true,
    });
  }
}
