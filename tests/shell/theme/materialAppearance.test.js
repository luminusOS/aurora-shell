import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { getCard, openPanel, waitForClipboardHistory } from '../support/clipboard.js';
import {
  createDesktop,
  getDockShape,
  runGlassScenarios,
  showBanner,
  showOsd,
} from '../support/material.js';
import { changeSettings, expect, waitForFrame, waitForLayout } from '../support/testUtils.js';
import { readFrame } from '../support/viewPixels.js';

const DESKTOP = 'rgb(224, 224, 224)';

const { dateMenu, quickSettings } = Main.panel.statusArea;
const { menu } = quickSettings;
const interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });

async function useVariant(variant) {
  interfaceSettings.set_string('color-scheme', `prefer-${variant}`);
  await waitForFrame(() => Main.getStyleVariant() === variant, `the ${variant} variant`);
}

/** Reads the gray level in the middle of each widget, without what is inside them. */
async function readLevels(shapes) {
  for (const shape of shapes) {
    for (const child of shape.get_children()) child.opacity = 0;
  }
  const [view] = global.stage.peek_stage_views();
  const { pixel } = await readFrame(view);
  return shapes.map((shape) => {
    const { x, y } = shape.get_transformed_extents().get_center();
    const [red, green, blue] = pixel(x, y);
    expect(Math.max(red, green, blue) - Math.min(red, green, blue) <= 2, `${shape} is not gray`);
    return green;
  });
}

function expectLevels(levels, expected, description) {
  const isClose = levels.every((level, index) => Math.abs(level - expected[index]) <= 3);
  expect(isClose, `${description}: the levels are ${levels} instead of ${expected}`);
}

async function mixesTheThemeWithTheDesktop() {
  const { shape: dock, dash } = getDockShape();
  dash._dashContainer.opacity = 0;
  menu.open({ animate: false });
  const { banner, source } = await showBanner();

  for (const [variant, bars, others] of [
    ['light', 230, 244],
    ['dark', 90, 90],
  ]) {
    await useVariant(variant);
    const osd = showOsd();
    const shapes = [Main.panel, dock, menu.box, banner, osd._hbox];
    await waitForFrame(
      () => shapes.every((shape) => shape.get_paint_opacity() === 255),
      'every surface to appear',
    );
    expectLevels(await readLevels(shapes), [bars, bars, others, others, others], variant);
  }

  source.destroy();
  menu.close({ animate: false });
}

async function keepsTheLineBelowTheBar() {
  await useVariant('light');
  const [view] = global.stage.peek_stage_views();
  const { pixel } = await readFrame(view);
  const { height } = Main.panel;
  const [[inside], [line]] = [pixel(300, height - 3), pixel(300, height - 1)];
  expect(line < inside - 5, `The last row of the bar is ${line} below ${inside}`);
}

/** The color of a widget in some state, from transparent to opaque. */
function getAlpha(widget, state) {
  if (state) widget.add_style_pseudo_class(state);
  const { alpha } = widget.get_theme_node().get_background_color();
  if (state) widget.remove_style_pseudo_class(state);
  return alpha;
}

/** The Shell has colors for opaque surfaces, which would show on glass or vanish in it. */
async function changesTheColorsOnGlass() {
  dateMenu.menu.open({ animate: false });
  const days = dateMenu._calendar._buttons;
  const opaque = days.filter((day) => getAlpha(day) > 0);
  const isToday = opaque.length === 1 && opaque[0].has_style_class_name('calendar-today');
  expect(isToday, `${opaque.length} days have a background`);
  for (const state of ['hover', 'focus', 'selected', 'active']) {
    const alpha = getAlpha(days[0], state);
    expect(alpha > 0 && alpha < 128, `A day has the alpha ${alpha} on ${state}`);
  }
  dateMenu.menu.close({ animate: false });
}

async function showsWhichButtonIsUnderThePointer() {
  const { banner, source } = await showBanner();
  banner.notification.addAction('Action', () => {});
  const button = banner._buttonBox.first_child;
  for (const variant of ['light', 'dark']) {
    await useVariant(variant);
    const [idle, hovered] = [getAlpha(button), getAlpha(button, 'hover')];
    expect(hovered >= idle + 0.07 * 255, `${variant}: the alpha goes from ${idle} to ${hovered}`);
  }
  source.destroy();
}

/** The clock has no other sign of the keyboard focus than its fill. */
async function showsTheFocusOfTheClock() {
  const getFill = (state) => {
    dateMenu.add_style_pseudo_class(state);
    // The weather shares the fill of the clock.
    const shadow = dateMenu._clockDisplay.get_parent().get_theme_node().get_box_shadow();
    dateMenu.remove_style_pseudo_class(state);
    return shadow.color.alpha;
  };
  for (const variant of ['light', 'dark']) {
    await useVariant(variant);
    const [hovered, focused, open] = ['hover', 'focus', 'checked'].map(getFill);
    expect(
      hovered < focused && focused === open,
      `${variant}: the alpha is ${hovered} on hover, ${focused} on focus and ${open} when open`,
    );
  }
}

/** The Shell has white text in High Contrast, even with the light styles of the extension. */
async function keepsTheCardsReadable() {
  const accessibility = new Gio.Settings({ schema_id: 'org.gnome.desktop.a11y.interface' });
  await waitForClipboardHistory();
  for (const variant of ['light', 'dark']) {
    await useVariant(variant);
    for (const isHigh of [true, false]) {
      accessibility.set_boolean('high-contrast', isHigh);
      const panel = await openPanel('A text');
      await waitForLayout();
      const card = getCard('A text');
      for (const state of [null, 'hover', 'active', 'selected']) {
        const situation = `on ${state}, ${variant}${isHigh ? ' in High Contrast' : ''}`;
        expect(getAlpha(card, state) === 255, `The card is translucent ${situation}`);
        const theme = card.get_theme_node();
        const [text, fill] = [theme.get_foreground_color(), theme.get_background_color()];
        const difference = Math.abs(text.green - fill.green);
        expect(difference > 150, `The text is ${difference} levels from its card ${situation}`);
      }
      panel.destroy();
    }
  }
}

async function followsTheStyle() {
  await useVariant('dark');
  for (const [style, thickness, opacity, expected] of [
    ['frosty', 0, 0, 90],
    ['glassy', 0, 0, 105],
    ['custom', 0, 0, 171],
    ['custom', 6, 50, 90],
    ['custom', 13, 100, 101],
  ]) {
    changeSettings({
      'shell-background-effects-style': style,
      'shell-background-effects-thickness': thickness,
      'shell-background-effects-opacity': opacity,
    });
    await waitForLayout();
    expectLevels(await readLevels([Main.panel]), [expected], `${style} ${thickness} ${opacity}`);
  }
}

async function darkensWithQuickSettings() {
  menu.open({ animate: false });
  menu._setDimmed(true);
  await waitForFrame(() => !menu._boxPointer.get_transition('@effects.dim.brightness'), 'the dim');
  expectLevels(await readLevels([menu.box]), [54], 'Below a menu of Quick Settings');
  menu._setDimmed(false);
  menu.close({ animate: false });
}

export async function run() {
  createDesktop(DESKTOP);
  // At the bottom, the dock would be behind the on-screen display.
  await runGlassScenarios(
    [
      mixesTheThemeWithTheDesktop,
      keepsTheLineBelowTheBar,
      changesTheColorsOnGlass,
      showsWhichButtonIsUnderThePointer,
      showsTheFocusOfTheClock,
      keepsTheCardsReadable,
      followsTheStyle,
      darkensWithQuickSettings,
    ],
    {
      'dock-position': 'left',
    },
  );
}
