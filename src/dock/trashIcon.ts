import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import type { PopupMenuItem } from 'resource:///org/gnome/shell/ui/popupMenu.js';

import { callAsync } from '~/core/callAsync.ts';
import { logger } from '~/core/logger.ts';
import { FixedIcon } from '~/dock/fixedIcon.ts';
import { gettext as _ } from '~/shared/i18n.ts';

const TRASH_URI = 'trash://';
const NAUTILUS_APP_ID = 'org.gnome.Nautilus.desktop';
const DELETE_BATCH_SIZE = 32;

/** The path of the only file manager the trash is opened with, if installed. */
export function getNautilusExecutable(): string | null {
  const nautilus = Shell.AppSystem.get_default().lookup_app(NAUTILUS_APP_ID);
  return nautilus ? nautilus.get_app_info().get_executable() : null;
}

export class TrashIcon extends FixedIcon {
  static {
    GObject.registerClass(this);
  }

  private _trash = Gio.File.new_for_uri(TRASH_URI);
  private _monitor: Gio.FileMonitor | null = null;
  private _refreshCancellable = new Gio.Cancellable();
  private _emptyItem: PopupMenuItem;

  constructor() {
    super(_('Trash'), getTrashIcon(true), () => this._open());

    this._emptyItem = this._menu.addAction(_('Empty Trash'), () => void this._emptyTrash());
    this._emptyItem.setSensitive(false);

    try {
      this._monitor = this._trash.monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
      this._monitor.connectObject('changed', () => void this._refresh(), this);
    } catch (error) {
      warn('Failed to monitor trash', error);
    }
    void this._refresh();
  }

  override destroy(): void {
    this._refreshCancellable.cancel();
    this._monitor?.cancel();
    super.destroy();
  }

  private async _refresh(): Promise<void> {
    this._refreshCancellable.cancel();
    const cancellable = new Gio.Cancellable();
    this._refreshCancellable = cancellable;

    try {
      const info = await callAsync(
        (callback) =>
          this._trash.query_info_async(
            Gio.FILE_ATTRIBUTE_TRASH_ITEM_COUNT,
            Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT,
            cancellable,
            callback,
          ),
        (result) => this._trash.query_info_finish(result),
      );
      if (cancellable.is_cancelled()) return;

      const empty = info.get_attribute_uint32(Gio.FILE_ATTRIBUTE_TRASH_ITEM_COUNT) === 0;
      this._setGicon(getTrashIcon(empty));
      this._emptyItem.setSensitive(!empty);
    } catch (error) {
      if (!cancellable.is_cancelled()) warn('Failed to read trash item count', error);
    }
  }

  private _open(): void {
    const context = global.create_app_launch_context(global.get_current_time(), -1);

    try {
      const executable = getNautilusExecutable();
      if (!executable) throw new Error('Nautilus is unavailable');

      Gio.AppInfo.create_from_commandline(
        GLib.shell_quote(executable),
        NAUTILUS_APP_ID,
        Gio.AppInfoCreateFlags.SUPPORTS_URIS | Gio.AppInfoCreateFlags.SUPPORTS_STARTUP_NOTIFICATION,
      ).launch_uris([TRASH_URI], context);
    } catch (error) {
      warn('Failed to open trash', error);
    }
  }

  private async _emptyTrash(): Promise<void> {
    try {
      const items = await callAsync(
        (callback) =>
          this._trash.enumerate_children_async(
            Gio.FILE_ATTRIBUTE_STANDARD_NAME,
            Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT,
            null,
            callback,
          ),
        (result) => this._trash.enumerate_children_finish(result),
      );

      let batch: Gio.FileInfo[];
      do {
        batch = await callAsync(
          (callback) =>
            items.next_files_async(DELETE_BATCH_SIZE, GLib.PRIORITY_DEFAULT, null, callback),
          (result) => items.next_files_finish(result),
        );
        await Promise.all(batch.map((info) => deleteFile(items.get_child(info))));
      } while (batch.length > 0);
      items.close_async(GLib.PRIORITY_DEFAULT, null, null);
    } catch (error) {
      warn('Failed to empty trash', error);
    }
  }
}

function getTrashIcon(empty: boolean): Gio.Icon {
  return Gio.ThemedIcon.new(empty ? 'user-trash' : 'user-trash-full');
}

async function deleteFile(file: Gio.File): Promise<void> {
  try {
    await callAsync(
      (callback) => file.delete_async(GLib.PRIORITY_DEFAULT, null, callback),
      (result) => file.delete_finish(result),
    );
  } catch (error) {
    warn('Failed to delete trashed item', error);
  }
}

function warn(message: string, error: unknown): void {
  logger.warn(`${message}: ${error}`, { prefix: 'DockTrash' });
}
