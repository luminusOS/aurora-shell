import Gio from 'gi://Gio';
import type { Dash } from 'resource:///org/gnome/shell/ui/dash.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { logger } from '~/core/logger.ts';
import type { DockOptions } from '~/dock/dockOptions.ts';
import { compareStorage, isExternalStorage } from '~/dock/externalStorage.ts';
import { ExternalStorageIcon } from '~/dock/externalStorageIcon.ts';
import type { FixedIcon } from '~/dock/fixedIcon.ts';
import { getNautilusExecutable, TrashIcon } from '~/dock/trashIcon.ts';

const STORAGE_SIGNALS = [
  'drive-connected',
  'drive-disconnected',
  'drive-changed',
  'volume-added',
  'volume-removed',
  'volume-changed',
  'mount-added',
  'mount-removed',
  'mount-changed',
];

/** Keeps external storage and the trash, in that order, between the apps and Show Apps. */
export class DashFixedItems {
  private _trash: TrashIcon | null = null;
  private _storage: ExternalStorageIcon[] = [];

  constructor(
    scope: LifecycleScope,
    private readonly _dash: Dash,
    { showTrash, showExternalStorage }: DockOptions,
    private readonly _onChanged: () => void,
  ) {
    if (showTrash) this._addTrash();
    if (showExternalStorage) this._trackStorage(scope);
    scope.onDispose(() => {
      for (const icon of this.icons) icon.destroy();
    });
  }

  get icons(): FixedIcon[] {
    return this._trash ? [...this._storage, this._trash] : this._storage;
  }

  get menuOpen(): boolean {
    return this.icons.some((icon) => icon.menuIsOpen);
  }

  private _addTrash(): void {
    if (!getNautilusExecutable()) {
      logger.debug('Trash icon disabled: Nautilus is unavailable', { prefix: 'DockDash' });
      return;
    }

    this._trash = this._add(new TrashIcon());
  }

  private _trackStorage(scope: LifecycleScope): void {
    const monitor = Gio.VolumeMonitor.get();
    const sync = (): void =>
      this._syncStorage(monitor.get_volumes().filter(isExternalStorage).sort(compareStorage));
    for (const signal of STORAGE_SIGNALS) scope.connect(monitor, signal, sync);
    sync();
  }

  /** Keeps the icons of the volumes that stay, so that their operations can finish. */
  private _syncStorage(volumes: Gio.Volume[]): void {
    const previous = this._storage;
    this._storage = volumes.map(
      (volume) =>
        previous.find((icon) => icon.volume === volume) ||
        this._add(new ExternalStorageIcon(volume)),
    );
    for (const icon of previous) {
      if (!this._storage.includes(icon)) icon.destroy();
    }

    const next = this._trash || this._dash._showAppsIcon;
    for (const icon of this._storage) {
      icon.sync();
      this._dash._dashContainer.set_child_below_sibling(icon, next);
    }
    this._onChanged();
  }

  private _add<T extends FixedIcon>(icon: T): T {
    icon.show(false);
    icon.icon.setIconSize(this._dash.iconSize);
    this._dash._hookUpLabel(icon);
    this._dash._dashContainer.insert_child_below(icon, this._dash._showAppsIcon);
    return icon;
  }
}
