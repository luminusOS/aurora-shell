import type Gio from 'gi://Gio';

/** Whether a volume is on a drive the user can take away, and can be opened. */
export function isExternalStorage(volume: Gio.Volume): boolean {
  const drive = volume.get_drive();
  if (!drive) return false;
  if (!drive.is_removable() && !drive.is_media_removable() && !drive.can_eject()) return false;

  const mount = volume.get_mount();
  return mount ? !mount.is_shadowed() : volume.can_mount();
}
