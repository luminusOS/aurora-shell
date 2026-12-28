import Gio from 'gi://Gio';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';

/**
 * Puts an object on the session bus until the scope ends. Parse `info` only once, when the module
 * loads: GJS never drops the lookup cache that GLib keeps for it, and a new interface that gets the
 * address of a freed one would use that cache, which crashes the Shell.
 */
export function exportObject(
  scope: LifecycleScope,
  info: Gio.DBusInterfaceInfo,
  path: string,
  object: object,
): Gio.DBusExportedObject {
  const exported = Gio.DBusExportedObject.wrapJSObject(info as any, object);
  exported.export(Gio.DBus.session, path);
  scope.onDispose(() => exported.unexport());
  return exported;
}
