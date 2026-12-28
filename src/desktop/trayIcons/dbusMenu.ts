import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { logger } from '~/core/logger.ts';
import type { TrayMenuEntry } from '~/desktop/trayIcons/trayMenu.ts';

type MenuNode = [id: number, properties: MenuProperties, children: MenuNode[]];
type MenuProperties = { type?: string; label?: unknown; enabled?: boolean; visible?: boolean };

const INTERFACE = 'com.canonical.dbusmenu';
const TIMEOUT_MS = 5000;
const ROOT_ID = 0;
const LOG_OPTIONS = { prefix: 'AuroraTray' };

/** Reads the menu that an application exports to D-Bus. */
export async function fetchMenu(
  busName: string,
  path: string,
  cancellable: Gio.Cancellable,
): Promise<TrayMenuEntry[]> {
  const call = (method: string, parameters: GLib.Variant, cancellable: Gio.Cancellable | null) =>
    Gio.DBus.session.call(
      busName,
      path,
      INTERFACE,
      method,
      parameters,
      null,
      Gio.DBusCallFlags.NONE,
      TIMEOUT_MS,
      cancellable,
    );

  // Some applications, such as Dropbox, only fill their menu when they get this.
  await call('AboutToShow', new GLib.Variant('(i)', [ROOT_ID]), cancellable).catch((e) =>
    logger.debug(`AboutToShow failed for ${busName}: ${e}`, LOG_OPTIONS),
  );
  const parameters = new GLib.Variant('(iias)', [ROOT_ID, -1, []]);
  const reply = await call('GetLayout', parameters, cancellable);

  const activate = (id: number) => {
    const event = new GLib.Variant('(isvu)', [
      id,
      'clicked',
      new GLib.Variant('i', 0),
      global.get_current_time(),
    ]);
    call('Event', event, null).catch((e) =>
      logger.warn(`Could not activate an entry of ${busName}: ${e}`, LOG_OPTIONS),
    );
  };
  const toEntries = (nodes: MenuNode[]): TrayMenuEntry[] =>
    nodes.flatMap(([id, properties, children]): TrayMenuEntry[] => {
      const { type, label = '', enabled = true, visible = true } = properties;
      if (!visible) return [];
      if (type === 'separator') return ['separator'];

      // Not every application sends a text.
      const entry = { label: removeMnemonic(String(label)), enabled };
      if (children.length > 0) return [{ ...entry, children: toEntries(children) }];

      return [{ ...entry, activate: () => activate(id) }];
    });

  const [, [, , nodes]] = reply.recursiveUnpack() as [number, MenuNode];
  return toEntries(nodes);
}

/** Underscores mark the key of an entry, unless there are two of them. */
function removeMnemonic(label: string): string {
  return label.replace(/_(_?)/g, '$1');
}
