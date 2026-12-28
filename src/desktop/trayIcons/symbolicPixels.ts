export type Color = readonly [red: number, green: number, blue: number];

const CHANNELS = 4;
const LEVELS = 256;

const SOLID_ALPHA = 128;
const TONE_TOLERANCE = 18;
// A few stray pixels do not make an icon colorful.
const REQUIRED_TONE_RATIO = 0.92;

/** Converts pixels from the byte order of StatusNotifierItem to the one of GdkPixbuf. */
export function argbToRgba(argb: Uint8Array): Uint8Array {
  const rgba = new Uint8Array(argb.length);
  for (let i = 0; i < argb.length; i += CHANNELS) {
    rgba[i] = argb[i + 1]!;
    rgba[i + 1] = argb[i + 2]!;
    rgba[i + 2] = argb[i + 3]!;
    rgba[i + 3] = argb[i]!;
  }
  return rgba;
}

/**
 * Tells whether alpha alone gives an image its shape, as in a symbolic icon.
 *
 * Being gray is not enough: a single color would erase the detail of a shaded logo, so the solid
 * pixels must also be about equally bright. Translucent ones are only the edges of the shape.
 */
export function isSymbolic(rgba: Uint8Array): boolean {
  const grays = new Uint32Array(LEVELS);
  let solidPixels = 0;

  for (let i = 0; i < rgba.length; i += CHANNELS) {
    if (rgba[i + 3]! < SOLID_ALPHA) continue;

    solidPixels++;
    const red = rgba[i]!;
    const green = rgba[i + 1]!;
    const blue = rgba[i + 2]!;
    if (Math.max(red, green, blue) - Math.min(red, green, blue) > TONE_TOLERANCE) continue;

    grays[Math.floor((red + green + blue) / 3)]!++;
  }

  return solidPixels > 0 && countOfMostCommonTone(grays) / solidPixels >= REQUIRED_TONE_RATIO;
}

/** Paints an image in a single color, keeping its alpha. */
export function paint(rgba: Uint8Array, [red, green, blue]: Color): Uint8Array {
  const painted = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += CHANNELS) {
    painted[i] = red;
    painted[i + 1] = green;
    painted[i + 2] = blue;
    painted[i + 3] = rgba[i + 3]!;
  }
  return painted;
}

function countOfMostCommonTone(grays: Uint32Array): number {
  const bandWidth = 2 * TONE_TOLERANCE + 1;
  let count = 0;
  let highest = 0;
  for (let level = 0; level < LEVELS; level++) {
    count += grays[level]!;
    if (level >= bandWidth) count -= grays[level - bandWidth]!;
    highest = Math.max(highest, count);
  }
  return highest;
}
