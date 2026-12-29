import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';

import { setMonitorScales } from '../support/displayConfig.js';
import { countCaptures, createDesktop, loadGlass } from '../support/material.js';
import {
  ensureOverviewHidden,
  expect,
  EXTENSION_UUID,
  runScenarios,
  waitForExtension,
  waitForFrame,
  waitForLayout,
  waitForTiming,
} from '../support/testUtils.js';
import { readFrame, readScreenshot } from '../support/viewPixels.js';

const FROSTED = { radius: 24, tintOpacity: 0 };
/**
 * Where the shape of the glass is, in a monitor.
 *
 * Its top is right below a step of the copied region, which could make up for a missing margin.
 */
const SHAPE = { x: 400, y: 386, width: 240, height: 100 };
/** Distance of a window to the glass that the blur still reaches. */
const NEAR = 4;

const isClose = (a, b, tolerance = 3) =>
  a.every((channel, index) => Math.abs(channel - b[index]) <= tolerance);

/** Opens a plain window and waits until its opening animation ends. */
async function openWindow(params) {
  const existing = new Set(global.get_window_actors());
  await Scripting.createTestWindow({ width: 320, height: 200, ...params });
  await Scripting.waitTestWindows();
  return waitForFrame(
    () =>
      global
        .get_window_actors()
        .find((actor) => !existing.has(actor) && actor.mapped && !Main.wm._mapping.has(actor)),
    'the test window',
  );
}

/** A glass in front of a black desktop, below nothing but its shape. */
class Scene {
  constructor(createGlass, look) {
    [this.view] = global.stage.peek_stage_views();
    this.desktop = createDesktop('black');

    // Like that of an on-screen display, the glass is inside what fades.
    this.surface = new Clutter.Actor();
    this.shape = new St.Widget({ ...SHAPE, style: 'border-radius: 16px;' });
    this.surface.add_child(this.shape);
    Main.uiGroup.add_child(this.surface);
    this.glass = createGlass(this.shape);
    this.glass.setLook(look);
    this.windows = [];
  }

  /** A point that the blur of a near window reaches. */
  get edge() {
    return [SHAPE.x + SHAPE.width / 2, SHAPE.y + 3];
  }

  get center() {
    return [SHAPE.x + SHAPE.width / 2, SHAPE.y + SHAPE.height / 2];
  }

  async openWindow(params) {
    const actor = await openWindow(params);
    this.windows.push(actor);
    return actor.meta_window;
  }

  /** Moves the window to that distance above the glass, or below its top when it is negative. */
  place(window, distance) {
    const frame = window.get_frame_rect();
    window.move_frame(
      true,
      SHAPE.x + (SHAPE.width - frame.width) / 2,
      SHAPE.y - distance - frame.height,
    );
  }

  /** Places the window and waits until its client has answered. */
  async settle(window, distance) {
    this.place(window, distance);
    for (let frame = 0; frame < 10; frame++) await waitForLayout();
  }

  async destroy() {
    await Scripting.destroyTestWindows();
    await waitForFrame(
      () => global.get_window_actors().length === 0 && Main.wm._destroying.size === 0,
      'the test windows to close',
    );
    this.surface.destroy();
    this.desktop.destroy();
  }
}

let createGlass = null;
let captures = null;

async function withScene(look, test) {
  const scene = new Scene(createGlass, look);
  try {
    await waitForFrame(() => scene.glass._capture || !look.radius, 'the first capture');
    await test(scene);
  } finally {
    await scene.destroy();
  }
}

async function blursWhatIsAroundIt() {
  await withScene(FROSTED, async (scene) => {
    const window = await scene.openWindow();
    scene.place(window, 200);
    const plain = await readFrame(scene.view);
    expect(isClose(plain.pixel(...scene.edge), [0, 0, 0]), 'Glass over black is not black');

    const frame = await readFrame(scene.view, () => scene.place(window, NEAR));
    const [x, y] = scene.edge;
    const [, , edge] = frame.pixel(x, y);
    const [, , center] = frame.pixel(...scene.center);
    expect(edge > 60, `The blur does not reach the glass: ${edge}`);
    expect(center < edge / 2, `The blur does not fade with the distance: ${edge}, ${center}`);
    expect(
      isClose(frame.pixel(x, SHAPE.y - 1), [0, 0, 0]),
      `The glass reaches out of its shape: ${frame.pixel(x, SHAPE.y - 1)}`,
    );
  });
}

async function doesNotFlickerWhenDetailsMove() {
  const look = { radius: 49.4, tintOpacity: 0 };
  await withScene(look, async (scene) => {
    const lines = new St.Widget();
    for (let x = 200; x < 840; x += 8)
      lines.add_child(new St.Widget({ x, width: 1, height: 720, style: 'background: white;' }));
    scene.desktop.add_child(lines);

    const levels = [];
    for (let shift = 0; shift < 8; shift++) {
      const { pixel } = await readFrame(scene.view, () => {
        lines.translation_x = shift;
        // Changes of other Shell surfaces do not make the glass copy them again.
        scene.glass.setLook(null);
        scene.glass.setLook(look);
      });
      levels.push(pixel(...scene.center)[1]);
    }
    const isSteady = levels.every((level) => Math.abs(level - 255 / 8) <= 4);
    expect(isSteady, `The lines give the levels ${levels}`);
  });
}

async function hasTheCornersOfItsShape() {
  await withScene({ radius: 0, tintOpacity: 0 }, async (scene) => {
    scene.desktop.style = 'background-color: rgb(0, 200, 0);';
    scene.shape.style = 'border-radius: 16px; background-color: rgba(200, 0, 0, 0);';
    const { x, y, width, height } = SHAPE;
    for (const [tintOpacity, expected] of [
      [1, [200, 0, 0]],
      [0.5, [100, 100, 0]],
    ]) {
      const { pixel } = await readFrame(scene.view, () =>
        scene.glass.setLook({ radius: 0, tintOpacity }),
      );
      for (const corner of [
        [x + 1, y + 1],
        [x + width - 2, y + 1],
        [x + 1, y + height - 2],
        [x + width - 2, y + height - 2],
      ]) {
        expect(isClose(pixel(...corner), [0, 200, 0]), `Wrong corner: ${pixel(...corner)}`);
      }
      for (const inside of [scene.center, [x + 1, y + height / 2], [x + 6, y + 6]])
        expect(isClose(pixel(...inside), expected), `Wrong tint: ${pixel(...inside)}`);
    }

    scene.surface.opacity = 128;
    const faded = await readFrame(scene.view);
    const color = faded.pixel(...scene.center);
    expect(isClose(color, [50, 150, 0]), `The glass does not fade with its shape: ${color}`);
  });
}

async function showsAWindowInTheFrameThatMovesIt() {
  await withScene(FROSTED, async (scene) => {
    // A copy that contained the glass itself would blur this bar a little more each time.
    const bar = new St.Widget({ ...SHAPE, y: SHAPE.y + 60, height: 8 });
    bar.style = 'background-color: white;';
    scene.desktop.add_child(bar);
    const points = [scene.edge, scene.center, [SHAPE.x + 20, SHAPE.y + 64]];

    const window = await scene.openWindow();
    const place = (isNear) => () => scene.place(window, isNear ? NEAR : 100);
    const expected = new Map();
    for (const isNear of [false, true]) {
      await readFrame(scene.view, place(isNear));
      await waitForLayout();
      const { pixel } = await readFrame(scene.view);
      expected.set(
        isNear,
        points.map((point) => pixel(...point)),
      );
    }

    const { image } = scene.glass._capture;
    captures.count = 0;
    const region = Mtk.Rectangle.new(SHAPE.x, SHAPE.y, SHAPE.width, SHAPE.height);
    for (let move = 1; move <= 8; move++) {
      const isNear = move % 2 === 0;
      const { clip, pixel } = await readFrame(scene.view, place(isNear));
      points.forEach((point, index) => {
        const color = pixel(...point);
        const reference = expected.get(isNear)[index];
        expect(
          isClose(color, reference, 1),
          `Move ${move}: ${point} is ${color} instead of ${reference}`,
        );
      });
      expect(
        clip.contains_rectangle(region) === Mtk.RegionOverlap.IN,
        `Move ${move} did not repaint the whole glass`,
      );
      expect(
        clip.contains_rectangle(scene.view.layout) === Mtk.RegionOverlap.PART,
        `Move ${move} repainted the whole monitor`,
      );
    }
    expect(captures.count === 8, `8 moves made ${captures.count} captures`);
    expect(scene.glass._capture.image === image, 'The glass replaced its textures');
  });
}

async function capturesOnlyWhenSomethingBehindItChanges() {
  await withScene(FROSTED, async (scene) => {
    const window = await scene.openWindow({ redraws: true });
    const [actor] = scene.windows;
    let redraws = 0;
    actor.connectObject('damaged', () => redraws++, scene.shape);

    scene.place(window, 100);
    await waitForLayout();
    captures.count = 0;
    const waitForRedraws = async (count) => {
      const until = redraws + count;
      await waitForFrame(() => redraws >= until, 'the window to redraw');
    };
    await waitForRedraws(10);
    expect(captures.count === 0, `A distant window caused ${captures.count} captures`);

    // The glass moves to the window, which does not notice.
    scene.shape.translation_y = NEAR - 100;
    await waitForRedraws(10);
    expect(captures.count >= 5, `A near window caused only ${captures.count} captures`);
  });
}

/** Mutter tells that a window changed, but not where. */
async function ignoresDistantChangesOfALargeWindow() {
  await withScene(FROSTED, async (scene) => {
    await scene.openWindow({ width: 1000, height: 600 });
    const [actor] = scene.windows;
    const spot = new St.Widget({ width: 40, height: 40 });
    actor.add_child(spot);
    const redraw = (color) =>
      readFrame(scene.view, () => {
        spot.style = `background-color: ${color};`;
        actor.emit('damaged');
      });

    spot.set_position(20, 20);
    await waitForLayout();
    captures.count = 0;
    for (const color of ['red', 'white', 'red', 'white']) await redraw(color);
    expect(captures.count === 0, `A distant change caused ${captures.count} captures`);

    // Behind the middle of the glass.
    const [, x, y] = actor.transform_stage_point(...scene.center);
    spot.set_position(x, y);
    await waitForLayout();
    for (const color of ['black', 'white']) await redraw(color);
    await waitForFrame(() => !scene.glass._request._pending, 'the copy');
    const shown = await readFrame(scene.view);
    const fresh = await readFrame(scene.view, () => scene.glass._request.invalidate());
    const [level, expected] = [shown, fresh].map(({ pixel }) => pixel(...scene.center));
    expect(isClose(level, expected, 1), `The glass shows ${level} instead of ${expected}`);
  });
}

async function waitsUntilAWindowHasAPlace() {
  await withScene(FROSTED, async (scene) => {
    const { get_transformed_extents: getExtents } = Clutter.Actor.prototype;
    let early = 0;
    Clutter.Actor.prototype.get_transformed_extents = function () {
      // Mutter 51.2 logs a warning for each of them.
      if (!this.allocation.is_initialized()) early++;
      return getExtents.call(this);
    };
    try {
      await scene.openWindow();
    } finally {
      Clutter.Actor.prototype.get_transformed_extents = getExtents;
    }
    expect(early === 0, `The glass asked ${early} times where a window without a layout is`);
  });
}

async function followsTheOrderOfTheWindows() {
  await withScene(FROSTED, async (scene) => {
    const lower = await scene.openWindow();
    const upper = await scene.openWindow();
    for (const window of [lower, upper]) await scene.settle(window, NEAR);

    captures.count = 0;
    await readFrame(scene.view, () => lower.raise());
    expect(captures.count > 0, 'The glass did not follow the order of the windows');

    await readFrame(scene.view, () => scene.windows[1].hide());
    const closed = await readFrame(scene.view, () => scene.windows[0].hide());
    expect(isClose(closed.pixel(...scene.edge), [0, 0, 0]), 'The glass still shows a window');
  });
}

async function followsTheWallpaper() {
  await withScene(FROSTED, async (scene) => {
    scene.desktop.hide();
    const [{ backgroundActor }] = Main.layoutManager._bgManagers;
    const { background } = backgroundActor.content;
    for (const level of [200, 100]) {
      const color = new Cogl.Color({ red: level, green: level, blue: level, alpha: 255 });
      const { pixel } = await readFrame(scene.view, () => background.set_color(color));
      const shown = pixel(...scene.center);
      expect(isClose(shown, [level, level, level]), `The wallpaper ${level} shows as ${shown}`);
    }
  });
}

async function keepsItsImageWhenPartOfItIsRepainted() {
  await withScene(FROSTED, async (scene) => {
    const window = await scene.openWindow();
    const reference = await readFrame(scene.view, () => scene.place(window, NEAR));
    captures.count = 0;
    for (let frame = 1; frame <= 5; frame++) {
      const partial = await readFrame(scene.view, () =>
        scene.shape.queue_redraw_with_clip(Mtk.Rectangle.new(100, 0, 40, 20)),
      );
      const color = partial.pixel(...scene.edge);
      expect(
        isClose(color, reference.pixel(...scene.edge), 0),
        `Frame ${frame} blurred the glass itself: ${color}`,
      );
    }
    await readFrame(scene.view);
    expect(captures.count === 0, `Repainting the glass caused ${captures.count} captures`);
  });
}

async function capturesOnceItIsVisible() {
  await withScene(FROSTED, async (scene) => {
    const window = await scene.openWindow();
    scene.surface.hide();
    scene.surface.opacity = 0;
    scene.place(window, NEAR);
    await waitForLayout();
    scene.surface.show();
    await waitForLayout();
    await waitForLayout();
    expect(!scene.glass._capture, 'A transparent glass was painted');

    const frame = await readFrame(scene.view, () => {
      scene.surface.opacity = 255;
    });
    const [, , blue] = frame.pixel(...scene.edge);
    expect(blue > 60, `The first visible frame has no blur: ${blue}`);
  });
}

/** The Shell shows the top bar again when the frame without the fullscreen window has begun. */
async function isBlurredInItsFirstFrame() {
  await withScene(FROSTED, async (scene) => {
    const window = await scene.openWindow();
    await scene.settle(window, NEAR);
    scene.surface.hide();
    await waitForLayout();

    const { pixel } = await readFrame(scene.view, () => {
      global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
        scene.surface.show();
        return GLib.SOURCE_REMOVE;
      });
    });
    const [, , blue] = pixel(...scene.edge);
    expect(blue > 60, `The first frame has no blur: ${blue}`);
  });
}

async function keepsItsColorWithoutACopy() {
  await withScene({ radius: 24, tintOpacity: 1 }, async (scene) => {
    scene.shape.style = 'background-color: rgba(200, 0, 0, 0);';
    const { blit } = Cogl.Framebuffer.prototype;
    Cogl.Framebuffer.prototype.blit = function (target, ...area) {
      if (target.get_width() < this.get_width()) throw new Error('Refused');
      return blit.call(this, target, ...area);
    };
    try {
      const { pixel } = await readFrame(scene.view, () => scene.glass._request.invalidate());
      const color = pixel(...scene.center);
      expect(isClose(color, [200, 0, 0]), `Without a copy, the glass is ${color}`);
    } finally {
      Cogl.Framebuffer.prototype.blit = blit;
    }
  });
}

async function followsItsShape() {
  await withScene({ radius: 24, tintOpacity: 1 }, async (scene) => {
    const { shape } = scene;
    shape.style = 'background-color: rgba(200, 0, 0, 0);';
    const changes = {
      translation: () => (shape.translation_y = 60),
      scale: () => shape.set_scale(0.5, 0.5),
      size: () => shape.set_size(100, 160),
      position: () => shape.set_position(200, 200),
      'position of the parent': () => scene.surface.set_position(30, 40),
      pivot: () => shape.set_pivot_point(0.5, 0.5),
    };
    for (const [name, change] of Object.entries(changes)) {
      const { pixel } = await readFrame(scene.view, change);
      const extents = shape.get_transformed_extents();
      const [left, top] = [extents.get_x(), extents.get_y()];
      const [right, bottom] = [left + extents.get_width(), top + extents.get_height()];
      for (const [x, y, isInside] of [
        [left + 1, top + 1, true],
        [right - 2, bottom - 2, true],
        [left - 2, top + 1, false],
        [right + 1, bottom + 1, false],
      ]) {
        const color = pixel(x, y);
        const expected = isInside ? [200, 0, 0] : [0, 0, 0];
        expect(isClose(color, expected), `After the ${name}, ${x},${y} is ${color}`);
      }
    }
  });
}

async function looksTheSameInScreenshots() {
  await withScene({ radius: 24, tintOpacity: 0.3 }, async (scene) => {
    const window = await scene.openWindow();
    const { pixel } = await readFrame(scene.view, () => scene.place(window, NEAR));
    const screenshot = await readScreenshot();
    for (const point of [scene.edge, scene.center]) {
      const [shown, captured] = [pixel(...point), screenshot(...point)];
      expect(isClose(shown, captured, 1), `${point} is ${captured} instead of ${shown}`);
    }
  });
}

async function copiesNothingWhileItsCloneIsPainted() {
  await withScene(FROSTED, async (scene) => {
    const window = await scene.openWindow();
    await scene.settle(window, 100);
    // It is painted before the windows, when most of the screen still shows the previous frame.
    scene.desktop.add_child(new Clutter.Clone({ source: scene.surface, x: -300 }));
    const { pixel } = await readFrame(scene.view, () => scene.place(window, NEAR));
    const [, , blue] = pixel(...scene.edge);
    expect(blue > 60, `The glass does not show the window: ${blue}`);
  });
}

async function survivesNewSettingsOfTheMonitor() {
  await withScene(FROSTED, async (scene) => {
    const window = await scene.openWindow();
    await scene.settle(window, 100);
    // Mutter replaces the view, although nothing moves.
    await setMonitorScales([1]);
    [scene.view] = global.stage.peek_stage_views();
    const { pixel } = await readFrame(scene.view, () => scene.place(window, NEAR));
    const [, , blue] = pixel(...scene.edge);
    expect(blue > 60, `The glass does not show the window: ${blue}`);
  });
}

async function letsTheShellRest() {
  await withScene(FROSTED, async (scene) => {
    const window = await scene.openWindow();
    const effect = new Clutter.DesaturateEffect();
    for (const situation of ['without effects', 'with an effect on the Shell']) {
      for (const distance of [100, NEAR]) await scene.settle(window, distance);
      let frames = 0;
      const id = global.stage.connect('after-update', () => frames++);
      await waitForTiming(1000, 'negative check that a still glass schedules no frames');
      global.stage.disconnect(id);
      // The Shell causes a few by itself, but restless glass would ask for one after the other.
      expect(frames <= 5, `A still glass caused ${frames} frames ${situation}`);
      Main.uiGroup.add_effect(effect);
    }
    Main.uiGroup.remove_effect(effect);
  });
}

async function goesAwayWithItsLook() {
  await withScene(FROSTED, async ({ glass, shape }) => {
    glass.setLook(null);
    expect(!glass.mapped && !glass._capture, 'The glass keeps its textures without a look');
    expect(!shape.has_style_class_name('aurora-glass'), 'The shape is still transparent');
    glass.setLook(FROSTED);
    expect(glass.mapped, 'The glass did not return with its look');
  });
}

async function goesAwayWithItsShape() {
  await withScene(FROSTED, async ({ glass, shape: target }) => {
    const shape = new St.Widget({ width: 100, height: 50 });
    target.add_child(shape);
    const destroyed = new Set();
    const watch = (candidate) => candidate.connect('destroy', () => destroyed.add(candidate));
    const inner = createGlass(target, shape);
    [glass, inner].forEach(watch);
    inner.setLook(FROSTED);
    await waitForLayout();

    // The dock destroys its background before the container that the glass is below.
    shape.destroy();
    expect(destroyed.has(inner) && !destroyed.has(glass), 'The glass survived its shape');
    target.destroy();
    expect(destroyed.has(glass), 'The glass survived its target');
    await waitForLayout();
  });
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  await ensureOverviewHidden();
  createGlass = await loadGlass();
  captures = await countCaptures();
  await runScenarios([
    blursWhatIsAroundIt,
    doesNotFlickerWhenDetailsMove,
    hasTheCornersOfItsShape,
    showsAWindowInTheFrameThatMovesIt,
    capturesOnlyWhenSomethingBehindItChanges,
    ignoresDistantChangesOfALargeWindow,
    waitsUntilAWindowHasAPlace,
    followsTheOrderOfTheWindows,
    followsTheWallpaper,
    keepsItsImageWhenPartOfItIsRepainted,
    capturesOnceItIsVisible,
    isBlurredInItsFirstFrame,
    keepsItsColorWithoutACopy,
    followsItsShape,
    looksTheSameInScreenshots,
    copiesNothingWhileItsCloneIsPainted,
    survivesNewSettingsOfTheMonitor,
    letsTheShellRest,
    goesAwayWithItsLook,
    goesAwayWithItsShape,
  ]);
}
