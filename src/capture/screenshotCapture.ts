import Clutter from 'gi://Clutter';
import type Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import type GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import St from 'gi://St';
import {
  captureScreenshot,
  type Geometry,
  type ScreenshotUI,
} from 'resource:///org/gnome/shell/ui/screenshot.js';
import { drawAnnotations } from '~/capture/annotationDrawing.ts';
import type { Annotation, Point } from '~/capture/annotationModel.ts';
import { callAsync } from '~/core/callAsync.ts';
import { getStageRectangle, type Rectangle, type Size } from '~/shared/geometry.ts';

/** The image selected in the screenshot UI. */
export type CaptureTarget = {
  texture: Cogl.Texture;
  /** The selected part of the texture, in its own pixels. */
  geometry: Geometry;
  /** Texture pixels for each logical pixel. */
  scale: number;
  /** Where the UI shows the image on the stage. Windows are usually shown smaller than they are. */
  area: Rectangle;
  /** Where the pointer is in the image, in logical pixels, if it is part of it. */
  pointer: Point | null;
};

// Clutter pads the texture of an offscreen effect by these many logical pixels before and after the
// actor, for painting that does not start or end at a whole pixel.
const EFFECT_PADDING_START = 2;
const EFFECT_PADDING_END = 1;

/** Renders its actor to a texture. */
class OverlayEffect extends Clutter.OffscreenEffect {
  static {
    GObject.registerClass(this);
  }
}

export function getCaptureTarget(ui: ScreenshotUI): CaptureTarget | null {
  return ui._windowButton.checked ? getWindowTarget(ui) : getAreaTarget(ui);
}

function getAreaTarget(ui: ScreenshotUI): CaptureTarget | null {
  const content = ui._stageScreenshot.content as Clutter.TextureContent | null;
  if (!content) return null;

  const [x, y, width, height] = ui._getSelectedGeometry(false);
  return {
    texture: content.get_texture(),
    geometry: ui._getSelectedGeometry(true),
    scale: ui._scale,
    area: { x, y, width, height },
    pointer: ui._cursor.visible ? { x: ui._cursor.x - x, y: ui._cursor.y - y } : null,
  };
}

function getWindowTarget(ui: ScreenshotUI): CaptureTarget | null {
  const window = ui._windowSelectors
    .flatMap((selector) => selector.windows())
    .find(({ checked }) => checked);
  if (!window?.windowContent) return null;

  const texture = window.windowContent.get_texture();
  return {
    texture,
    geometry: [0, 0, texture.get_width(), texture.get_height()],
    scale: window.bufferScale,
    area: getStageRectangle(window.child._actor),
    pointer: ui._cursor.visible && window.getCursorTexture() ? window.cursorPoint : null,
  };
}

/** Encodes the image, without the pointer and the annotations. */
export async function encodeCaptureTarget(target: CaptureTarget): Promise<GLib.Bytes> {
  const { texture, geometry, scale } = target;
  const [x, y, width, height] = geometry;
  const stream = Gio.MemoryOutputStream.new_resizable();
  await callAsync(
    (callback) =>
      Shell.Screenshot.composite_to_stream(
        texture,
        x,
        y,
        width,
        height,
        scale,
        null,
        0,
        0,
        1,
        stream,
        callback,
      ),
    (result) => Shell.Screenshot.composite_to_stream_finish(result),
  );
  stream.close(null);
  return stream.steal_as_bytes();
}

/** Saves the image like the Shell does, with the annotations on top. */
export async function captureAnnotatedScreenshot(
  ui: ScreenshotUI,
  target: CaptureTarget,
  annotations: readonly Annotation[],
): Promise<Gio.File | undefined> {
  const { texture, geometry, scale } = target;
  const size = {
    width: Math.ceil(geometry[2] / scale),
    height: Math.ceil(geometry[3] / scale),
  };
  const overlay = renderOverlay(ui, target, size, annotations);

  // The Shell draws a pointer over the screenshot, and takes any texture for it.
  return captureScreenshot(texture, geometry, scale, {
    texture: overlay,
    x: geometry[0] - EFFECT_PADDING_START * scale,
    y: geometry[1] - EFFECT_PADDING_START * scale,
    scale: (size.width + EFFECT_PADDING_START + EFFECT_PADDING_END) / overlay.get_width(),
  });
}

/** Renders the pointer and the annotations over a transparent background. */
function renderOverlay(
  ui: ScreenshotUI,
  { geometry, scale, area, pointer }: CaptureTarget,
  size: Size,
  annotations: readonly Annotation[],
): Cogl.Texture {
  const overlay = new Clutter.Actor({
    ...size,
    x: Math.round(area.x),
    y: Math.round(area.y),
    clip_to_allocation: true,
  });
  if (pointer) {
    const { content, width, height } = ui._cursor;
    overlay.add_child(new Clutter.Actor({ content, ...pointer, width, height }));
  }

  const canvas = new St.DrawingArea(size);
  canvas.connect('repaint', () => {
    const cr = canvas.get_context();
    const zoom = geometry[2] / scale / area.width;
    cr.scale(zoom, zoom);
    cr.translate(-area.x, -area.y);
    drawAnnotations(cr, annotations);
    cr.$dispose();
  });
  overlay.add_child(canvas);

  const effect = new OverlayEffect();
  overlay.add_effect(effect);
  global.stage.add_child(overlay);
  try {
    // Painting a single pixel of the overlay renders all of it to the texture of the effect.
    global.stage.paint_to_content(
      new Mtk.Rectangle({ x: overlay.x, y: overlay.y, width: 1, height: 1 }),
      1,
      null,
      Clutter.PaintFlag.NONE,
    );
    const texture = effect.get_texture();
    if (!texture) throw new Error('The annotations were not rendered');

    return texture;
  } finally {
    overlay.destroy();
  }
}
