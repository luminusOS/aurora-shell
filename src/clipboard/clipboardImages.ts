import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import type { ClipboardEntry, ImageEntry } from '~/clipboard/clipboardLog.ts';
import { callAsync } from '~/core/callAsync.ts';
import { isIOError } from '~/core/ioErrors.ts';
import { logger } from '~/core/logger.ts';

const LOG_PREFIX = 'ClipboardHistory';
const THUMBNAIL_SIZE = 640;

/** The files of an entry start with its number. */
const ENTRY_FILE = /^\d+\./;

export function thumbnailPathFor(filePath: string): string {
  return filePath.replace(/\.[^./]+$/, '') + '.thumb.png';
}

/** The folder with the copied images and their thumbnails. */
export class ClipboardImages {
  constructor(private readonly _directory: string) {}

  /** Saves an image and its thumbnail. Fails when the data is not an image of that type. */
  async save(
    id: string,
    mimeType: string,
    bytes: GLib.Bytes,
    cancellable: Gio.Cancellable,
  ): Promise<string> {
    GLib.mkdir_with_parents(this._directory, 0o700);

    // The number of a deleted entry can be used again.
    const name = `${id}.${GLib.uuid_string_random()}.${mimeType.split('/')[1]}`;
    const path = GLib.build_filenamev([this._directory, name]);
    try {
      await writeFile(path, bytes, cancellable);
      await checkFormat(path, mimeType, cancellable);

      const thumbnail = await createThumbnail(bytes, cancellable);
      await writeThumbnail(thumbnailPathFor(path), thumbnail, cancellable);
    } catch (error) {
      this.delete(path);
      throw error;
    }
    return path;
  }

  delete(path: string): void {
    deleteFile(path);
    deleteFile(thumbnailPathFor(path));
  }

  /** Deletes the files that no entry uses, and leaves out the entries that lost part of theirs. */
  async reconcile(entries: ClipboardEntry[]): Promise<ClipboardEntry[]> {
    let sizes: Map<string, number>;
    try {
      sizes = await this._listFiles();
    } catch (error) {
      logger.warn('Failed to list clipboard images:', { prefix: LOG_PREFIX }, error);
      return entries;
    }

    const isWhole = ({ filePath, contentKey }: ImageEntry): boolean => {
      // The rest of the path can differ, because the home directory may be reached through a link.
      const size = sizes.get(GLib.path_get_basename(filePath));
      // The key has the size of the image. A power failure can leave less of it.
      const [, expected] = /:(\d+)-/.exec(contentKey) || [];
      return size !== undefined && (!expected || Number(expected) === size);
    };
    const kept = entries.filter((entry) => entry.kind === 'text' || isWhole(entry));
    for (const entry of kept) {
      if (entry.kind === 'text') continue;

      sizes.delete(GLib.path_get_basename(entry.filePath));
      sizes.delete(GLib.path_get_basename(thumbnailPathFor(entry.filePath)));
    }

    for (const name of sizes.keys()) {
      if (ENTRY_FILE.test(name)) deleteFile(GLib.build_filenamev([this._directory, name]));
    }
    return kept;
  }

  /** The size of each file, by name. */
  private async _listFiles(): Promise<Map<string, number>> {
    const directory = Gio.File.new_for_path(this._directory);
    const sizes = new Map<string, number>();
    try {
      const files = await callAsync(
        (callback) =>
          directory.enumerate_children_async(
            'standard::name,standard::size',
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
            GLib.PRIORITY_DEFAULT,
            null,
            callback,
          ),
        (result) => directory.enumerate_children_finish(result),
      );
      for await (const file of files) sizes.set(file.get_name(), file.get_size());
    } catch (error) {
      if (!isIOError(error, Gio.IOErrorEnum.NOT_FOUND)) throw error;
    }
    return sizes;
  }
}

async function writeFile(
  path: string,
  bytes: GLib.Bytes,
  cancellable: Gio.Cancellable,
): Promise<void> {
  const file = Gio.File.new_for_path(path);
  await callAsync(
    (callback) =>
      file.replace_contents_bytes_async(
        bytes,
        null,
        false,
        Gio.FileCreateFlags.PRIVATE,
        cancellable,
        callback,
      ),
    (result) => file.replace_contents_finish(result),
  );
}

/** Reads only the header of the file. */
async function checkFormat(
  path: string,
  mimeType: string,
  cancellable: Gio.Cancellable,
): Promise<void> {
  const [format] = await callAsync(
    (callback) => GdkPixbuf.Pixbuf.get_file_info_async(path, cancellable, callback),
    (result) => GdkPixbuf.Pixbuf.get_file_info_finish(result),
  );
  const expected = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;
  if (!format?.get_mime_types()?.includes(expected))
    throw new Error(`Image data does not match ${mimeType}`);
}

function createThumbnail(
  bytes: GLib.Bytes,
  cancellable: Gio.Cancellable,
): Promise<GdkPixbuf.Pixbuf> {
  return callAsync(
    (callback) =>
      GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(
        Gio.MemoryInputStream.new_from_bytes(bytes),
        THUMBNAIL_SIZE,
        THUMBNAIL_SIZE,
        true,
        cancellable,
        callback,
      ),
    (result) => GdkPixbuf.Pixbuf.new_from_stream_finish(result),
  );
}

/** Only being cancelled is an error: an image is still useful without its thumbnail. */
async function writeThumbnail(
  path: string,
  thumbnail: GdkPixbuf.Pixbuf,
  cancellable: Gio.Cancellable,
): Promise<void> {
  try {
    const png = Gio.MemoryOutputStream.new_resizable();
    await callAsync(
      (callback) => thumbnail.save_to_streamv_async(png, 'png', null, null, cancellable, callback),
      (result) => GdkPixbuf.Pixbuf.save_to_stream_finish(result),
    );
    png.close(null);
    await writeFile(path, png.steal_as_bytes(), cancellable);
  } catch (error) {
    cancellable.set_error_if_cancelled();
    deleteFile(path);
    logger.warn('Failed to create clipboard image thumbnail:', { prefix: LOG_PREFIX }, error);
  }
}

function deleteFile(path: string): void {
  try {
    Gio.File.new_for_path(path).delete(null);
  } catch (error) {
    if (isIOError(error, Gio.IOErrorEnum.NOT_FOUND)) return;

    logger.warn(`Failed to delete clipboard media: ${path}`, { prefix: LOG_PREFIX }, error);
  }
}
