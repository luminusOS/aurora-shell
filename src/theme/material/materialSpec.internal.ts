export type MaterialStyle = 'frosty' | 'glassy' | 'custom';

export type MaterialFrost = {
  /** Step of the frost thickness, from 0 to 13. */
  thickness: number;
  /** Position of the glass opacity slider, from 0 to 1. */
  opacity: number;
};

export type MaterialLook = {
  /** Blur radius, twice the standard deviation as in Clutter, in logical pixels. */
  radius: number;
  tintOpacity: number;
};

/** Blur that COSMIC 1.3 was measured to produce at each step of its frost thickness. */
const RADII = [5.2, 14.1, 16.7, 30, 36.4, 43, 49.4, 56, 87.2, 105.4, 123.6, 142, 160.6, 179.1];

const MAX_THICKNESS = RADII.length - 1;

const PRESETS: Record<Exclude<MaterialStyle, 'custom'>, MaterialFrost> = {
  frosty: { thickness: 6, opacity: 0.5 },
  // COSMIC has 3/14 here, which leaves text with a contrast of 2.5:1 over a window of the opposite
  // color. This is the most transparent glass that gives it 4.5:1.
  glassy: { thickness: 5, opacity: 0.41 },
};

/** Follows COSMIC: thicker frost needs less tint, and the slider reaches further down than up. */
function getTintOpacity({ thickness, opacity }: MaterialFrost): number {
  const offset = (opacity - 0.5) / 0.5;
  return 0.9 - (0.3 * thickness) / MAX_THICKNESS + offset * (offset < 0 ? 0.6 : 0.1);
}

export function getMaterialLook(style: MaterialStyle, custom: MaterialFrost): MaterialLook {
  const frost = style === 'custom' ? custom : PRESETS[style];
  return { radius: RADII[frost.thickness]!, tintOpacity: getTintOpacity(frost) };
}
