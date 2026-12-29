import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import type GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { ParsedClipboardUrl } from '~/clipboard/clipboardCardState.ts';
import { highlightCodeMarkup } from '~/clipboard/codeHighlight.ts';
import type { LinkPreview } from '~/clipboard/linkPreview.ts';
import { PREVIEW_IMAGE_EDGE } from '~/clipboard/linkPreviewImageFormat.ts';
import { gettext as _ } from '~/shared/i18n.ts';

/** More than a card can show. Laying out a longer line could block the whole Shell. */
const MAX_LINE_CHARS = 1000;
const MAX_CODE_LINES = 5;

/** The buttons, which come and go, are as high as this. */
const MIN_TEXT_HEIGHT = 32;
const MAX_TEXT_HEIGHT = 82;

/**
 * Shows as many lines as fit in a card.
 *
 * The scroll view gives the cards their minimum height, which is a single line for a text that can
 * be ellipsized.
 */
class TextCardLayout extends Clutter.BinLayout {
  static {
    GObject.registerClass(this);
  }

  override vfunc_get_preferred_height(
    container: Clutter.Actor,
    forWidth: number,
  ): [number, number] {
    const [, natural] = super.vfunc_get_preferred_height(container, forWidth);
    const height = Math.max(MIN_TEXT_HEIGHT, Math.min(natural, MAX_TEXT_HEIGHT));
    return [height, height];
  }
}

export function buildTextCard(text: string): St.Widget {
  const label = new St.Label({
    style_class: 'aurora-clipboard-item-label',
    text: text.trim().slice(0, MAX_LINE_CHARS).replace(/\s+/g, ' '),
    y_align: Clutter.ActorAlign.CENTER,
    x_expand: true,
    y_expand: true,
  });
  label.clutter_text.line_wrap = true;

  const card = createCard(new TextCardLayout());
  card.add_child(label);
  return card;
}

export function buildCodeCard(text: string): St.Widget {
  const lines = text.split('\n');
  const shownLines = lines.slice(0, MAX_CODE_LINES).map((line) => line.slice(0, MAX_LINE_CHARS));

  const content = new St.BoxLayout({
    style_class: 'aurora-clipboard-item-code',
    x_expand: true,
    y_expand: true,
  });
  content.add_child(
    new St.Label({
      style_class: 'aurora-clipboard-item-code-gutter',
      text: shownLines.map((_line, index) => index + 1).join('\n'),
    }),
  );
  const code = new St.Label({ style_class: 'aurora-clipboard-item-code-label', x_expand: true });
  const variant = Main.getStyleVariant() === 'light' ? 'light' : 'dark';
  code.clutter_text.set_markup(highlightCodeMarkup(shownLines.join('\n'), variant));
  content.add_child(code);

  const card = createCard();
  card.add_child(content);
  if (lines.length > MAX_CODE_LINES) {
    card.add_child(
      new St.Label({
        style_class: 'aurora-clipboard-item-code-badge',
        text: _('%d lines').format(lines.length),
        x_align: Clutter.ActorAlign.END,
        y_align: Clutter.ActorAlign.END,
        x_expand: true,
        y_expand: true,
      }),
    );
  }
  return card;
}

export function buildLinkCard(url: ParsedClipboardUrl, preview?: LinkPreview): St.Widget {
  const content = new St.BoxLayout({
    style_class: 'aurora-clipboard-item-link',
    x_expand: true,
    y_expand: true,
  });
  if (preview?.thumbnail) content.add_child(createLinkThumbnail(preview.thumbnail));

  const body = new St.BoxLayout({
    style_class: 'aurora-clipboard-item-link-body',
    orientation: Clutter.Orientation.VERTICAL,
    y_align: Clutter.ActorAlign.CENTER,
    x_expand: true,
  });
  body.add_child(
    new St.Label({
      style_class: 'aurora-clipboard-item-link-title',
      text: preview?.title || url.host,
    }),
  );
  if (preview?.description) body.add_child(new St.Label({ text: preview.description }));
  body.add_child(
    new St.Label({
      style_class: 'aurora-clipboard-item-link-url',
      text: url.host + (url.path === '/' ? '' : url.path),
    }),
  );
  content.add_child(body);

  const card = createCard();
  card.add_child(content);
  return card;
}

/** The card itself has the image as its background. */
export function buildImageCard(missing: boolean): St.Widget {
  const card = createCard();
  if (missing) {
    card.add_child(
      new St.Icon({
        style_class: 'aurora-clipboard-image-missing',
        icon_name: 'image-missing-symbolic',
        icon_size: 28,
      }),
    );
  }
  return card;
}

/** The parts of a card lie on top of each other. */
function createCard(layout = new Clutter.BinLayout()): St.Widget {
  return new St.Widget({ layout_manager: layout, x_expand: true, y_expand: true });
}

function createLinkThumbnail(pixels: GLib.Bytes): St.Widget {
  const edge = PREVIEW_IMAGE_EDGE;
  const content = St.ImageContent.new_with_preferred_size(56, 56) as St.ImageContent;
  const context = global.stage.context.get_backend().get_cogl_context();
  content.set_bytes(context, pixels, Cogl.PixelFormat.RGBA_8888, edge, edge, edge * 4);
  return new St.Widget({
    style_class: 'aurora-clipboard-item-link-thumb',
    content,
    y_align: Clutter.ActorAlign.CENTER,
  });
}
