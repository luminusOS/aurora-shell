import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import type { PopupMenuItem } from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { ShellMountOperation } from 'resource:///org/gnome/shell/ui/shellMountOperation.js';

import { callAsync } from '~/core/callAsync.ts';
import { isIOError } from '~/core/ioErrors.ts';
import { logger } from '~/core/logger.ts';
import { FixedIcon } from '~/dock/fixedIcon.ts';
import { gettext as _ } from '~/shared/i18n.ts';

/** Opens and ejects a volume, one operation at a time. */
export class ExternalStorageIcon extends FixedIcon {
  static {
    GObject.registerClass(this);
  }

  readonly volume: Gio.Volume;
  private _ejectItem: PopupMenuItem;
  private _busy = false;
  private _cancellable = new Gio.Cancellable();

  constructor(volume: Gio.Volume) {
    super(volume.get_name(), volume.get_icon(), () => this._open());

    this.volume = volume;
    this._ejectItem = this._menu.addAction(_('Eject'), () => this._eject());
    this.sync();
  }

  /** Shows the current state of the volume. */
  sync(): void {
    const canEject = this.volume.can_eject();
    const mount = this.volume.get_mount();

    this.setLabelText(this.volume.get_name());
    this._setGicon(this.volume.get_icon());
    this._openItem.label.text = mount ? _('Open') : _('Mount and Open');
    this._openItem.setSensitive(!this._busy);
    this._ejectItem.label.text = canEject ? _('Eject') : _('Unmount');
    this._ejectItem.setSensitive(!this._busy && (canEject || Boolean(mount?.can_unmount())));
  }

  override destroy(): void {
    this._cancellable.cancel();
    super.destroy();
  }

  private _open(): void {
    void this._run(_('Failed to open “%s”'), async () => {
      if (!this.volume.get_mount())
        await this._callWithDialogs(
          (operation, callback) =>
            this.volume.mount(Gio.MountMountFlags.NONE, operation, this._cancellable, callback),
          (result) => this.volume.mount_finish(result),
        );

      const uri = this.volume.get_mount()?.get_root().get_uri();
      if (!uri) throw new Error('Volume is not mounted');

      const context = global.create_app_launch_context(global.get_current_time(), -1);
      await callAsync(
        (callback) =>
          Gio.app_info_launch_default_for_uri_async(uri, context, this._cancellable, callback),
        (result) => Gio.app_info_launch_default_for_uri_finish(result),
      );
    });
  }

  private _eject(): void {
    void this._run(_('Failed to eject “%s”'), async () => {
      const mount = this.volume.get_mount();
      const flags = Gio.MountUnmountFlags.NONE;

      if (this.volume.can_eject())
        await this._callWithDialogs(
          (operation, callback) =>
            this.volume.eject_with_operation(flags, operation, this._cancellable, callback),
          (result) => this.volume.eject_with_operation_finish(result),
        );
      else if (mount)
        await this._callWithDialogs(
          (operation, callback) =>
            mount.unmount_with_operation(flags, operation, this._cancellable, callback),
          (result) => mount.unmount_with_operation_finish(result),
        );
    });
  }

  /** Makes a call that may ask for a password or which applications to close. */
  private async _callWithDialogs(
    start: (operation: Gio.MountOperation, callback: Gio.AsyncReadyCallback) => void,
    finish: (result: Gio.AsyncResult) => boolean,
  ): Promise<void> {
    const operation = new ShellMountOperation(this.volume);
    try {
      await callAsync((callback) => start(operation.mountOp, callback), finish);
    } finally {
      operation.close();
    }
  }

  private async _run(failure: string, operation: () => Promise<void>): Promise<void> {
    if (this._busy) return;

    this._busy = true;
    this.sync();
    try {
      await operation();
    } catch (error) {
      if (!isHandled(error)) this._reportFailure(failure, error);
    }

    this._busy = false;
    if (!this._cancellable.is_cancelled()) this.sync();
  }

  private _reportFailure(failure: string, error: unknown): void {
    const title = failure.format(this.volume.get_name());
    const { message } = error as Error;
    logger.warn(`${title}: ${message}`, { prefix: 'DockStorage' });
    Main.notifyError(title, message);
  }
}

/** Whether the user already knows, or the icon no longer exists. */
function isHandled(error: unknown): boolean {
  const { CANCELLED, FAILED_HANDLED } = Gio.IOErrorEnum;
  return isIOError(error, FAILED_HANDLED) || isIOError(error, CANCELLED);
}
