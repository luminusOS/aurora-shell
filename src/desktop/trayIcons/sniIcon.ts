import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import { logger } from '~/core/logger.ts';
import { argbToRgba } from '~/desktop/trayIcons/symbolicPixels.ts';

export type SniPixmap = [width: number, height: number, argb: Uint8Array];

const MIN_PIXMAP_SIZE = 8;
const LOOKUP_SIZE = 24;
const EXTENSIONS = ['', '.svg', '.png', '.xpm'];
const SUBDIRECTORIES = [
  '',
  'icons',
  'hicolor/16x16/apps',
  'hicolor/24x24/apps',
  'hicolor/32x32/apps',
];

/** Finds the icon that an application describes in one or more ways. */
export function findSniIcon(
  name: string,
  themePath: string,
  pixmaps: SniPixmap[],
): Gio.Icon | null {
  return (
    loadFile(name, themePath) ||
    loadPixmap(pixmaps) ||
    (name ? Gio.ThemedIcon.new_with_default_fallbacks(name) : null)
  );
}

function loadFile(name: string, themePath: string): Gio.Icon | null {
  try {
    const path = findFile(name, themePath);
    if (!path) return null;

    // St gives the symbolic ones their color.
    if (path.toLowerCase().endsWith('.svg'))
      return new Gio.FileIcon({ file: Gio.File.new_for_path(path) });

    return GdkPixbuf.Pixbuf.new_from_file(path);
  } catch (e) {
    logger.warn(`Could not load ${name} from ${themePath}: ${e}`, { prefix: 'AuroraTray' });
    return null;
  }
}

function findFile(name: string, themePath: string): string | null {
  const exists = (path: string) => GLib.file_test(path, GLib.FileTest.EXISTS);
  if (name.startsWith('/')) return exists(name) ? name : null;
  if (!name || !themePath) return null;

  const theme = St.IconTheme.new();
  theme.append_search_path(themePath);
  const info = theme.lookup_icon(name, LOOKUP_SIZE, St.IconLookupFlags.FORCE_SIZE);
  if (info) return info.get_filename();

  // Applications also give names that include the extension, or have a directory of another form.
  const candidates = SUBDIRECTORIES.flatMap((directory) =>
    EXTENSIONS.map((extension) =>
      GLib.build_filenamev([themePath, directory, `${name}${extension}`]),
    ),
  );
  return candidates.find(exists) || null;
}

function loadPixmap(pixmaps: SniPixmap[]): GdkPixbuf.Pixbuf | null {
  const [largest] = pixmaps.toSorted(([first], [second]) => second - first);
  if (!largest) return null;

  const [width, height, argb] = largest;
  const isUsable = Math.min(width, height) >= MIN_PIXMAP_SIZE && argb.length >= width * height * 4;
  if (!isUsable) return null;

  return GdkPixbuf.Pixbuf.new_from_bytes(
    argbToRgba(argb),
    GdkPixbuf.Colorspace.RGB,
    true,
    8,
    width,
    height,
    width * 4,
  );
}
