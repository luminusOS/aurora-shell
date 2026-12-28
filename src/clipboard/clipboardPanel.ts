import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { ClearHistoryDialog } from '~/clipboard/clearHistoryDialog.ts';
import type { EntryActions } from '~/clipboard/clipboardItem.ts';
import { ClipboardList } from '~/clipboard/clipboardList.ts';
import { placeBelow, placeNearPointer } from '~/clipboard/clipboardPosition.ts';
import type { ClipboardStore } from '~/clipboard/clipboardStore.ts';
import { getStageRectangle } from '~/shared/geometry.ts';
import { gettext as _ } from '~/shared/i18n.ts';
import { createIcon } from '~/shared/icons.ts';
import { Tooltip } from '~/shared/ui/tooltip.ts';

export interface ClipboardActions extends EntryActions {
  readonly incognito: boolean;
  setIncognito(active: boolean): void;
  clear(): void;
}

/** Shows the history. Creating it opens it, and destroying it closes it. */
export class ClipboardPanel extends St.BoxLayout {
  static {
    GObject.registerClass(this);
  }

  private readonly _searchEntry: St.Entry;
  private readonly _clearButton: St.Button;
  private readonly _list: ClipboardList;

  constructor(
    private readonly _store: ClipboardStore,
    private readonly _actions: ClipboardActions,
    anchor?: Clutter.Actor,
  ) {
    super({
      style_class: 'popup-menu-content aurora-clipboard-panel',
      orientation: Clutter.Orientation.VERTICAL,
      reactive: true,
    });

    this._searchEntry = createSearchEntry();
    this._clearButton = createButton('user-trash-symbolic');
    this._clearButton.accessible_name = _('Clear Clipboard History');
    this._clearButton.connect('clicked', () => this._confirmClear());
    Main.uiGroup.add_child(new Tooltip(this._clearButton, _('Clear Clipboard History')));

    const searchRow = new St.BoxLayout({ style_class: 'aurora-clipboard-search-row' });
    searchRow.add_child(this._searchEntry);
    searchRow.add_child(this._createIncognitoButton());
    searchRow.add_child(this._clearButton);
    this.add_child(searchRow);

    this._list = new ClipboardList(_actions);
    this.add_child(this._list);
    this._sync();

    this._searchEntry.clutter_text.connect('text-changed', () => {
      this._list.selected = null;
      this._sync();
    });
    _store.connectObject('changed', () => this._onStoreChanged(), this);
    Main.layoutManager.connectObject('monitors-changed', () => this.destroy(), this);

    this._open(anchor);
  }

  private _createIncognitoButton(): St.Button {
    const button = createButton('aurora-incognito-symbolic');
    button.toggle_mode = true;
    button.checked = this._actions.incognito;

    const tooltip = new Tooltip(button, '');
    Main.uiGroup.add_child(tooltip);

    const syncLabel = () => {
      const label = button.checked ? _('Resume Clipboard History') : _('Pause Clipboard History');
      button.accessible_name = label;
      tooltip.text = label;
    };
    syncLabel();
    button.connect('notify::checked', () => {
      this._actions.setIncognito(button.checked);
      syncLabel();
    });
    return button;
  }

  private _open(anchor?: Clutter.Actor): void {
    const { x, y, width, height } = getPlace(anchor);
    this.set_position(x, y);
    this.set_size(width, height);

    // Dialogs, the on-screen keyboard and the screenshot UI stay above.
    Main.uiGroup.insert_child_below(this, Main.layoutManager.modalDialogGroup);
    Main.pushModal(this, { actionMode: Shell.ActionMode.POPUP });
    global.focus_manager.add_group(this);
    this._searchEntry.grab_key_focus();

    const keys = new Clutter.KeyController();
    keys.connect('key-press', () => this._onKeyPress(keys));
    // This comes before the widgets of the panel can use the key.
    this.add_action_full('aurora-clipboard-panel-keys', Clutter.EventPhase.CAPTURE, keys);

    // While the panel has the grab, it also gets the clicks outside of it.
    const click = new Clutter.ClickGesture({ recognize_on_press: true });
    click.connect('may-recognize', () => {
      const target = global.stage.get_event_actor(click.get_point_event(0));
      return !target || !this.contains(target);
    });
    click.connect('recognize', () => this.destroy());
    this.add_action(click);
  }

  private _sync(): void {
    const query = this._searchEntry.text;
    this._clearButton.reactive = this._store.loaded;
    this._list.setEntries(this._store.search(query), query !== '');
  }

  private _onStoreChanged(): void {
    this._sync();
    // The cards are new, so the one that had the focus is gone.
    if (!global.stage.get_key_focus() && !this._list.focusSelected())
      this._searchEntry.grab_key_focus();
  }

  private _onKeyPress(keys: Clutter.KeyController): boolean {
    const [, key] = keys.get_key();
    if (key === Clutter.KEY_Escape) {
      this.destroy();
      return Clutter.EVENT_STOP;
    }

    const [, pressed, latched] = keys.get_state();
    const control = (pressed | latched) & Clutter.ModifierType.CONTROL_MASK;
    if (control && (key === Clutter.KEY_f || key === Clutter.KEY_F)) {
      this._searchEntry.grab_key_focus();
      return Clutter.EVENT_STOP;
    }

    // Outside of the search, these keys belong to the focused widget.
    if (!this._searchEntry.clutter_text.has_key_focus()) return Clutter.EVENT_PROPAGATE;

    switch (key) {
      case Clutter.KEY_Up:
        this._list.moveSelection(-1);
        return Clutter.EVENT_STOP;
      case Clutter.KEY_Down:
        this._list.moveSelection(1);
        return Clutter.EVENT_STOP;
      case Clutter.KEY_Return:
      case Clutter.KEY_KP_Enter:
        if (this._list.selected) this._actions.activate(this._list.selected.entry);
        return Clutter.EVENT_STOP;
      default:
        return Clutter.EVENT_PROPAGATE;
    }
  }

  private _confirmClear(): void {
    const dialog = new ClearHistoryDialog(() => this._actions.clear());
    this.connectObject('destroy', () => dialog.destroy(), dialog);
    dialog.open();
  }
}

function createSearchEntry(): St.Entry {
  const entry = new St.Entry({
    style_class: 'aurora-clipboard-search',
    hint_text: _('Search Clipboard History…'),
    accessible_name: _('Search Clipboard History…'),
    can_focus: true,
    x_expand: true,
  });
  entry.set_primary_icon(
    new St.Icon({
      icon_name: 'edit-find-symbolic',
      icon_size: 16,
      style_class: 'aurora-clipboard-search-icon',
    }),
  );
  return entry;
}

function createButton(iconName: string): St.Button {
  return new St.Button({
    style_class: 'icon-button flat',
    can_focus: true,
    child: createIcon(iconName),
  });
}

function getPlace(anchor?: Clutter.Actor) {
  const { layoutManager } = Main;
  if (anchor) {
    const monitor = layoutManager.findIndexForActor(anchor);
    return placeBelow(getStageRectangle(anchor), layoutManager.getWorkAreaForMonitor(monitor));
  }

  const [x, y] = global.get_pointer();
  const monitor = global.display.get_current_monitor();
  return placeNearPointer(x, y, layoutManager.getWorkAreaForMonitor(monitor));
}
