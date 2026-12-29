import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';

import { waitForCondition } from './testUtils.js';

/** Returns a function that reads the color of a pixel of the texture. */
async function readTexture(texture) {
  const stream = Gio.MemoryOutputStream.new_resizable();
  const [width, height] = [texture.get_width(), texture.get_height()];
  const image = await new Promise((resolve, reject) => {
    Shell.Screenshot.composite_to_stream(
      ...[texture, 0, 0, width, height, 1, null, 0, 0, 1, stream],
      (_source, result) => {
        try {
          resolve(Shell.Screenshot.composite_to_stream_finish(result));
        } catch (error) {
          reject(error);
        }
      },
    );
  });
  stream.close(null);

  const pixels = image.get_pixels();
  return (x, y) => {
    const start = image.rowstride * Math.floor(y) + image.n_channels * Math.floor(x);
    return [...pixels.slice(start, start + 3)];
  };
}

/** Reads what a monitor shows, without painting it again. Takes positions in the stage. */
export async function readView(view) {
  const source = view.get_framebuffer();
  const [width, height] = [source.get_width(), source.get_height()];
  const texture = Cogl.Texture2D.new_with_size(source.get_context(), width, height);
  const target = Cogl.Offscreen.new_with_texture(texture);
  target.allocate();
  source.blit(target, 0, 0, 0, 0, width, height);

  const { layout } = view;
  const scale = view.get_scale();
  const readPixel = await readTexture(texture);
  return (x, y) => readPixel((x - layout.x) * scale, (y - layout.y) * scale);
}

/**
 * Makes a change and reads the first frame after it, as the monitor shows it.
 *
 * `clip` is what the frame repainted, or null when that was everything.
 */
export async function readFrame(view, change = () => global.stage.queue_redraw()) {
  let frame = null;
  const id = global.stage.connect_after('paint-view', (_stage, paintedView, clip) => {
    if (frame || paintedView !== view) return;
    // The stage frees the region after the signal.
    frame = { pixel: readView(view), clip: clip && clip.copy() };
  });
  try {
    change();
    await waitForCondition({
      evaluate: () => frame,
      signals: [[global.stage, 'after-update']],
      description: 'a frame after the change',
    });
  } finally {
    global.stage.disconnect(id);
  }
  return { clip: frame.clip, pixel: await frame.pixel };
}

/** Reads a screenshot of the whole stage, by position in the stage. */
export async function readScreenshot() {
  const [content, scale] = await new Shell.Screenshot().screenshot_stage_to_content();
  const readPixel = await readTexture(content.get_texture());
  return (x, y) => readPixel(x * scale, y * scale);
}
