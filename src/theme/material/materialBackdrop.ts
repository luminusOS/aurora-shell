import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import St from 'gi://St';

import { LifecycleScope } from '~/core/lifecycleScope.ts';
import { logger } from '~/core/logger.ts';
import {
  BlurredCopy,
  createGlassNode,
  type GlassPipelines,
  type GlassSurface,
} from '~/theme/material/materialBackdropPaint.internal.ts';
import { MaterialCaptureRequest } from '~/theme/material/materialCaptureRequest.internal.ts';
import type { MaterialLook } from '~/theme/material/materialSpec.internal.ts';
import { MaterialSources } from '~/theme/material/materialSources.internal.ts';

/** Makes the background of the shape transparent, but keeps its color for the tint. */
const GLASS_CLASS = 'aurora-glass';

/** Lets the glass move a little without a new copy of what is behind it. */
const REGION_STEP = 64;

type Capture = {
  image: BlurredCopy;
  /** Stage position of the first pixel of the image. */
  x: number;
  y: number;
  scale: number;
  colorState: Clutter.ColorState;
};

/** Finds the view that shows most of an area. */
function findView(area: Mtk.Rectangle): Clutter.StageView | null {
  let found: Clutter.StageView | null = null;
  let largest = 0;
  for (const view of global.stage.peek_stage_views()) {
    const [, shown] = view.layout.intersect(area);
    if (shown.area() <= largest) continue;

    largest = shown.area();
    found = view;
  }
  return found;
}

function getSampledRegion(
  area: Mtk.Rectangle,
  radius: number,
  layout: Mtk.Rectangle,
): Mtk.Rectangle {
  // The blur of Clutter reaches three standard deviations.
  const reach = 1.5 * radius;
  const x = Math.floor((area.x - reach) / REGION_STEP) * REGION_STEP;
  const y = Math.floor((area.y - reach) / REGION_STEP) * REGION_STEP;
  const right = Math.ceil((area.x + area.width + reach) / REGION_STEP) * REGION_STEP;
  const bottom = Math.ceil((area.y + area.height + reach) / REGION_STEP) * REGION_STEP;
  const [, region] = layout.intersect(Mtk.Rectangle.new(x, y, right - x, bottom - y));
  return region;
}

/**
 * Glass behind a Shell surface.
 *
 * The Shell draws docks and menus into textures of their own, where nothing can read the screen.
 * The glass is therefore a sibling right below `target`, and copies the place, corners, color and
 * opacity of `shape`, the widget inside it whose background the glass replaces.
 */
export class MaterialBackdrop extends Clutter.Actor {
  static {
    GObject.registerClass(this);
  }

  private _look: MaterialLook | null = null;
  private _capture: Capture | null = null;
  private _request: MaterialCaptureRequest | null = null;
  private _sources: MaterialSources | null = null;
  private _mapping: LifecycleScope | null = null;
  private readonly _pipelines: GlassPipelines;

  constructor(
    pipelines: GlassPipelines,
    private readonly _target: Clutter.Actor,
    private readonly _shape: St.Widget,
  ) {
    super({ name: 'aurora-material-backdrop', visible: false });
    this._pipelines = { image: pipelines.image.copy(), tint: pipelines.tint.copy() };
    _shape.connectObject(
      'notify::mapped',
      () => this._sync(),
      'destroy',
      () => this.destroy(),
      this,
    );
  }

  /** Changes the look, or hides the glass when it is null. */
  setLook(look: MaterialLook | null): void {
    this.hide();
    this._look = look;
    if (look) this._shape.add_style_class_name(GLASS_CLASS);
    else this._shape.remove_style_class_name(GLASS_CLASS);
    this._sync();
  }

  override vfunc_map(): void {
    super.vfunc_map();
    const mapping = new LifecycleScope();
    this._mapping = mapping;
    let hasMoved = true;
    mapping.connect(global.stage, 'before-update', () => {
      this._restack();
      if (hasMoved) this._follow();
      hasMoved = false;
    });
    for (let actor = this._shape as Clutter.Actor | null; actor; actor = actor.get_parent()) {
      mapping.connect(actor, 'notify', () => (hasMoved = true));
      // Animations are applied before an update, but layout happens during it.
      mapping.connect(actor, 'notify::allocation', () => this._follow());
    }
    mapping.connect(this, 'stage-views-changed', () => this._follow());

    // Mutter does not paint what an opaque window covers in the group of the windows, so a copy
    // would show the menu that the dock went below.
    if (this._look?.radius && !(this.get_parent() instanceof Meta.WindowGroup)) {
      const request = new MaterialCaptureRequest();
      const sources = new MaterialSources(request, this, this._target);
      this._request = request;
      this._sources = sources;
      mapping.onDispose(() => {
        sources.destroy();
        request.destroy();
      });
    }
    // The frame may have begun already, as when the top bar comes back after a fullscreen window.
    if (!this.is_in_clone_paint()) this._follow();
  }

  override vfunc_unmap(): void {
    this._mapping?.dispose();
    this._mapping = null;
    this._request = null;
    this._sources = null;
    this._capture = null;
    super.vfunc_unmap();
  }

  override vfunc_allocate(): void {
    this.set_allocation(this._getShapeBox());
  }

  override vfunc_paint_node(root: Clutter.PaintNode, context: Clutter.PaintContext): void {
    if (!this.is_in_clone_paint()) this._updateCapture(context);

    const opacity = this._shape.get_paint_opacity();
    const extents = this.get_transformed_extents();
    if (opacity === 0 || extents.get_width() === 0) return;

    const theme = this._shape.get_theme_node();
    const box = this.get_content_box();
    const scale = this._capture ? this._capture.scale : this.get_resource_scale();
    const width = extents.get_width() * scale;
    const height = extents.get_height() * scale;
    const cornerRadius =
      (theme.get_border_radius(St.Corner.TOPLEFT) * width) / this._shape.allocation.get_width();
    const surface: GlassSurface = {
      imageSize: [width, height],
      area: [0, 0, width, height],
      cornerRadius: Math.min(cornerRadius, width / 2, height / 2),
      brightness: this._getBrightness(),
    };

    if (this._capture) {
      const { image, x, y, colorState } = this._capture;
      surface.imageSize = [image.width, image.height];
      surface.area = [(extents.get_x() - x) * scale, (extents.get_y() - y) * scale, width, height];
      const white = new Cogl.Color({
        red: opacity,
        green: opacity,
        blue: opacity,
        alpha: opacity,
      });
      this._pipelines.image.set_layer_texture(0, image.image);
      // Unlike the color of the theme, the copied pixels need no conversion for the view.
      context.push_color_state(colorState);
      createGlassNode(this._pipelines.image, white, box, surface).paint(context);
      context.pop_color_state();
    }

    const tint = theme.get_background_color();
    tint.alpha = Math.round(opacity * this._look!.tintOpacity);
    tint.premultiply();
    root.add_child(createGlassNode(this._pipelines.tint, tint, box, surface));
  }

  private _updateCapture(context: Clutter.PaintContext): void {
    const framebuffer = context.get_framebuffer();
    const granted = this._request?.take(framebuffer);
    if (!granted) return;

    const { view, area } = granted;
    const scale = view.get_scale();
    const radius = this._getRadius() * scale;
    try {
      let image = this._capture && this._capture.image;
      if (image?.width !== area.width || image.height !== area.height || image.radius !== radius) {
        image = new BlurredCopy(framebuffer.get_context(), area.width, area.height, radius);
      }
      image.update(context, area.x, area.y);
      this._capture = {
        image,
        x: view.layout.x + area.x / scale,
        y: view.layout.y + area.y / scale,
        scale,
        colorState: view.color_state,
      };
    } catch (error) {
      logger.debug('Could not copy the screen', { prefix: 'Material' }, error);
      this._capture = null;
    }
  }

  private _sync(): void {
    const parent = this._target.get_parent();
    const visible = this._look !== null && this._shape.mapped && parent !== null;
    if (visible && this.get_parent() !== parent) {
      this.get_parent()?.remove_child(this);
      parent.insert_child_below(this, this._target);
    }
    this.visible = visible;
  }

  private _restack(): void {
    if (this.get_next_sibling() === this._target) return;

    this.get_parent()?.set_child_below_sibling(this, this._target);
  }

  private _follow(): void {
    this.allocate(this._getShapeBox());
    if (!this._request || !this._sources) return;

    const extents = this.get_transformed_extents();
    const area = Mtk.Rectangle.from_graphene_rect(extents, Mtk.RoundingStrategy.GROW);
    const view = findView(area);
    if (!view) return;

    const region = getSampledRegion(area, this._getRadius(), view.layout);
    if (this._request.setRegion(view, region)) this._sources.setRegion(region);
  }

  private _getRadius(): number {
    return this._look!.radius * St.ThemeContext.get_for_stage(global.stage).scale_factor;
  }

  /** Quick Settings darkens its card with an effect while one of its menus is open. */
  private _getBrightness(): number {
    const effect = this._target.get_effect('dim') as Clutter.BrightnessContrastEffect | null;
    return effect?.enabled ? 1 + effect.get_brightness()[0] : 1;
  }

  private _getShapeBox(): Clutter.ActorBox {
    const parent = this.get_parent();
    const [width, height] = this._shape.allocation.get_size();
    // Before its first layout, an actor has a negative size and no valid transformation.
    if (width < 0) return new Clutter.ActorBox();

    const start = this._shape.apply_relative_transform_to_point(parent, new Graphene.Point3D());
    const end = this._shape.apply_relative_transform_to_point(
      parent,
      new Graphene.Point3D({ x: width, y: height }),
    );
    return new Clutter.ActorBox({ x1: start.x, y1: start.y, x2: end.x, y2: end.y });
  }
}
