import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export function isIOError(error: unknown, code: number): boolean {
  return error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, code);
}

/** The name of an error that came over D-Bus, or an empty string for any other. */
export function getRemoteError(error: unknown): string {
  return (error instanceof GLib.Error && Gio.DBusError.get_remote_error(error)) || '';
}
