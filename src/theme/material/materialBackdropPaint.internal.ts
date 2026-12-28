import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';

/** Widest blur that is cheap. Wider ones halve the copy until this is enough. */
const MAX_RADIUS = 12;

const DECLARATIONS = `
  uniform vec2 image_size;
  uniform vec4 shape;
  uniform float corner_radius;
  uniform float brightness;
`;

// The saturation and the grain, which hides color bands, are those of Mutter's background blur.
const FROST = `
  vec3 color = cogl_color_out.rgb;
  vec2 pixel = floor(cogl_tex_coord_in[0].xy * image_size);
  float grain = fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715)))) - 0.5;
  color = mix(vec3(dot(color, vec3(0.2126, 0.7152, 0.0722))), color, 1.25);
  cogl_color_out.rgb = color + 0.015 * grain * cogl_color_out.a;
`;

const SURFACE = `
  vec2 half_size = shape.zw / 2.0;
  vec2 corner = abs(cogl_tex_coord_in[0].xy * image_size - shape.xy - half_size);
  corner += corner_radius - half_size;
  float distance = length(max(corner, 0.0)) + min(max(corner.x, corner.y), 0.0) - corner_radius;
  cogl_color_out.rgb *= brightness;
  cogl_color_out *= clamp(0.5 - distance, 0.0, 1.0);
`;

/** What paints the two layers of a glass: the blurred image, and the tint over it. */
export type GlassPipelines = { image: Cogl.Pipeline; tint: Cogl.Pipeline };

export type GlassSurface = {
  /** Size, in pixels, of the image that the glass is a part of. */
  imageSize: [number, number];
  /** Position and size of the glass in that image. */
  area: [number, number, number, number];
  cornerRadius: number;
  brightness: number;
};

function createPipeline(context: Cogl.Context, shader: string): Cogl.Pipeline {
  const pipeline = Cogl.Pipeline.new(context);
  pipeline.set_layer_null_texture(0);
  pipeline.set_layer_wrap_mode(0, Cogl.PipelineWrapMode.CLAMP_TO_EDGE);
  pipeline.add_snippet(Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, DECLARATIONS, shader));
  // This is the default, but Cogl ignores the transparency of a snippet until the blending is set.
  pipeline.set_blend('RGBA = ADD(SRC_COLOR, DST_COLOR * (1 - SRC_COLOR[A]))');
  return pipeline;
}

/** Creates the pipelines that every glass copies, so that they share the compiled shaders. */
export function createGlassPipelines(context: Cogl.Context): GlassPipelines {
  return {
    image: createPipeline(context, FROST + SURFACE),
    tint: createPipeline(context, SURFACE),
  };
}

/** Creates the node that paints one layer of a glass over `box`, in a premultiplied color. */
export function createGlassNode(
  pipeline: Cogl.Pipeline,
  color: Cogl.Color,
  box: Clutter.ActorBox,
  { imageSize, area, cornerRadius, brightness }: GlassSurface,
): Clutter.PaintNode {
  const setUniform = (name: string, ...value: number[]) => {
    pipeline.set_uniform_float(pipeline.get_uniform_location(name), value.length, 1, value);
  };
  pipeline.set_color(color);
  setUniform('image_size', ...imageSize);
  setUniform('shape', ...area);
  setUniform('corner_radius', cornerRadius);
  setUniform('brightness', brightness);

  const [x, y, width, height] = area;
  const [imageWidth, imageHeight] = imageSize;
  const node = Clutter.PipelineNode.new(pipeline);
  node.add_texture_rectangle(
    box,
    x / imageWidth,
    y / imageHeight,
    (x + width) / imageWidth,
    (y + height) / imageHeight,
  );
  return node;
}

/** Blurred copy of a part of a framebuffer. */
export class BlurredCopy {
  readonly image: Cogl.Texture;
  private readonly _copy: Cogl.Offscreen;
  private readonly _passes: Clutter.PaintNode[] = [];

  constructor(
    private readonly _context: Cogl.Context,
    readonly width: number,
    readonly height: number,
    readonly radius: number,
  ) {
    let image: Cogl.Texture = Cogl.Texture2D.new_with_size(_context, width, height);
    this._copy = Cogl.Offscreen.new_with_texture(image);
    this._copy.allocate();
    // Shrinking it at once would skip pixels, and small details would flicker as they move.
    while (radius > MAX_RADIUS) {
      width = Math.ceil(width / 2);
      height = Math.ceil(height / 2);
      radius /= 2;
      image = this._addPass(image, width, height);
    }
    this.image = this._addPass(image, width, height, radius);
  }

  /** Copies and blurs the pixels at that position, or returns false if the driver cannot. */
  update(context: Clutter.PaintContext, x: number, y: number): boolean {
    const source = context.get_framebuffer();
    if (!source.blit(this._copy, x, y, 0, 0, this.width, this.height)) return false;

    for (const pass of this._passes) pass.paint(context);
    return true;
  }

  /** Adds a step that draws the source into a new texture of that size. */
  private _addPass(source: Cogl.Texture, width: number, height: number, radius = 0): Cogl.Texture {
    const box = new Clutter.ActorBox({ x1: 0, y1: 0, x2: width, y2: height });
    const pipeline = Cogl.Pipeline.new(this._context);
    pipeline.set_layer_texture(0, source);
    let content: Clutter.PaintNode = Clutter.PipelineNode.new(pipeline);
    content.add_rectangle(box);
    if (radius > 0) {
      const blur = Clutter.BlurNode.new(width, height, radius);
      blur.add_rectangle(box);
      blur.add_child(content);
      content = blur;
    }

    const image = Cogl.Texture2D.new_with_size(this._context, width, height);
    const target = Cogl.Offscreen.new_with_texture(image);
    target.allocate();
    target.orthographic(0, 0, width, height, 0, 1);
    const pass = Clutter.LayerNode.new_to_framebuffer(target, pipeline);
    pass.add_child(content);
    this._passes.push(pass);
    return image;
  }
}
