import type Gio from 'gi://Gio';

/** Whether a volume is on a drive the user can take away, and can be opened. */
export function isExternalStorage(volume: Gio.Volume): boolean {
  const drive = volume.get_drive();
  if (!drive) return false;
  if (!drive.is_removable() && !drive.is_media_removable() && !drive.can_eject()) return false;

  const mount = volume.get_mount();
  return mount ? !mount.is_shadowed() : volume.can_mount();
}

/** Compares the key that a volume asks to be sorted by, or else its name. */
export function compareStorage(first: Gio.Volume, second: Gio.Volume): number {
  const getKey = (volume: Gio.Volume): string => volume.get_sort_key() || volume.get_name();
  return getKey(first).localeCompare(getKey(second));
}
