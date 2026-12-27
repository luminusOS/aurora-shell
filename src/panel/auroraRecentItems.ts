import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { isIOError } from '~/core/ioErrors.ts';
import { logger } from '~/core/logger.ts';

Gio._promisify(Gio.File.prototype, 'load_contents_async');

export type RecentItem = { uri: string; title: string };

function getName(uri: string): string {
  if (uri.startsWith('file:')) return Gio.File.new_for_uri(uri).get_basename() || uri;

  return GLib.Uri.unescape_string(uri, null) || uri;
}

/** Reads what applications have opened last, the newest first. */
export async function readRecentItems(
  limit: number,
  cancellable: Gio.Cancellable,
): Promise<RecentItem[]> {
  const path = GLib.build_filenamev([GLib.get_user_data_dir(), 'recently-used.xbel']);
  const bookmarks = new GLib.BookmarkFile();
  try {
    const [contents] = await Gio.File.new_for_path(path).load_contents_async(cancellable);
    bookmarks.load_from_data(contents);
  } catch (error) {
    if (!cancellable.is_cancelled() && !isIOError(error, Gio.IOErrorEnum.NOT_FOUND))
      logger.warn('Could not read the recent items', { prefix: 'AuroraMenu' }, error);
    return [];
  }

  return bookmarks
    .get_uris()
    .map((uri) => ({ uri, time: bookmarks.get_modified_date_time(uri).to_unix() }))
    .sort((a, b) => b.time - a.time)
    .slice(0, limit)
    .map(({ uri }) => ({ uri, title: bookmarks.get_title(uri) || getName(uri) }));
}
