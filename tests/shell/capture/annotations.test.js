/* eslint camelcase: ["error", { properties: "never", allow: ["^script_"] }] */

import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';
import { createInput } from '../support/input.js';
import {
  ensureOverviewHidden,
  EXTENSION_UUID,
  findTooltip,
  getAuroraModule,
  getAuroraSettings,
  waitForExtension,
  waitForFrame,
  waitForModuleState,
  waitForTiming,
} from '../support/testUtils.js';

const RED = '224,27,36';

export function init() {
  Scripting.defineScriptEvent('drawingFollowsPointer', 'The pointer draws over the screenshot');
  Scripting.defineScriptEvent('textUsesKeyboard', 'Text ends with Enter and is undone with Ctrl+Z');
  Scripting.defineScriptEvent('areaExported', 'A saved area has its annotations in place');
  Scripting.defineScriptEvent('windowExported', 'A saved window has its annotations in place');
  Scripting.defineScriptEvent('drawingInterrupted', 'Closing the UI drops an unfinished drawing');
  Scripting.defineScriptEvent('recognitionCancelled', 'Closing the UI stops the recognition');
  Scripting.defineScriptEvent('disabledInUse', 'Disabling the module releases the open UI');
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  await ensureOverviewHidden();

  const settings = getAuroraSettings();
  const interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
  settings.set_boolean('module-capture-tools', true);
  await waitForModuleState(settings, 'module-capture-tools', 'capture-tools', true);

  const ui = Main.screenshotUI;
  const { overlay } = getAuroraModule('capture-tools');
  const { model, toolbar, ocr, _canvas: canvas } = overlay;
  const input = createInput();

  const waitForControls = (opacity) =>
    waitForFrame(
      () => [toolbar, ui._panel, ui._closeButton].every((actor) => actor.opacity === opacity),
      `the controls to reach opacity ${opacity}`,
    );
  const open = async () => {
    await ui.open();
    await waitForFrame(() => ui.mapped && ui.opacity === 255, 'the screenshot UI to open');
  };
  const drawRectangle = async (from, to) => {
    const count = model.annotations.length;
    overlay.selectTool('solid-rectangle');
    await input.moveTo(from);
    input.setButton('PRESSED');
    await input.moveTo(to);
    input.setButton('RELEASED');
    await waitForFrame(() => model.annotations.length > count, 'the rectangle to be drawn');
  };
  const save = async () => {
    let file = null;
    const id = ui.connect('screenshot-taken', (_ui, result) => {
      file = result;
    });
    await ui._onCaptureButtonClicked();
    await waitForFrame(() => file, 'the screenshot to be saved');
    ui.disconnect(id);
    await waitForFrame(() => !ui.visible, 'the screenshot UI to close');
    if (model.annotations.length > 0) throw new Error('Annotations outlived the screenshot UI');
    return GdkPixbuf.Pixbuf.new_from_file(file.get_path());
  };

  try {
    // The pointer starts in the hot corner, so the first motion would open the overview.
    interfaceSettings.set_boolean('enable-hot-corners', false);
    await Scripting.createTestWindow({ width: 640, height: 400 });
    await Scripting.waitTestWindows();

    await open();
    setSelection(ui, { x: 100, y: 200, width: 400, height: 220 });
    toolbar.get_allocation_box();
    const toolbarEnd = toolbar.get_transformed_extents().get_bottom_left().y;
    if (toolbarEnd !== 188) throw new Error(`The toolbar ends at ${toolbarEnd} instead of 188`);
    overlay.selectTool('solid-rectangle');
    await input.moveTo([200, 260]);
    input.setButton('PRESSED');
    await input.moveTo([300, 340]);
    await waitForControls(100);
    if (model.annotations.length > 0 || model.visibleAnnotations.length !== 1)
      throw new Error('The rectangle was finished before the pointer was released');
    input.setButton('RELEASED');
    await waitForControls(255);
    const points = model.annotations.map((annotation) => JSON.stringify(annotation.points)).join();
    if (points !== '[{"x":200,"y":260},{"x":300,"y":340}]')
      throw new Error(`The rectangle does not follow the pointer: ${points}`);
    Scripting.scriptEvent('drawingFollowsPointer');

    overlay.selectTool('text');
    await input.moveTo([400, 300]);
    input.setButton('PRESSED');
    input.setButton('RELEASED');
    await waitForFrame(() => overlay._textEntry?.mapped, 'the text entry to appear');
    await input.press(Clutter.KEY_a);
    await input.press(Clutter.KEY_Return);
    if (!ui.visible || overlay._textEntry) throw new Error('Enter did more than ending the text');
    if (model.annotations[1]?.text !== 'a') throw new Error('Enter did not keep the text');
    await input.press(Clutter.KEY_z, Clutter.KEY_Control_L);
    if (model.annotations.length !== 1) throw new Error('Ctrl+Z did not undo the text');
    Scripting.scriptEvent('textUsesKeyboard');

    const area = await save();
    if (area.width !== 400 || area.height !== 220)
      throw new Error(`The saved area measures ${area.width}x${area.height}`);
    expectRectangle(area, { x: 100, y: 60, width: 100, height: 80 }, 0);
    Scripting.scriptEvent('areaExported');

    await open();
    ui._windowButton.checked = true;
    const [window] = ui._windowSelectors.flatMap((selector) => selector.windows());
    window.checked = true;
    const preview = window.child._actor;
    await waitForFrame(
      () => preview.get_transformed_extents().get_width() > 0,
      'the window preview',
    );
    const extents = preview.get_transformed_extents();
    const at = (fraction) => [
      extents.get_x() + extents.get_width() * fraction,
      extents.get_y() + extents.get_height() * fraction,
    ];
    await drawRectangle(at(0.25), at(0.75));
    const picture = await save();
    const { width, height } = picture;
    if (width === Math.round(extents.get_width()))
      throw new Error('The preview has the size of the window, so its scale is not tested');
    // The window is larger than its preview, so the edges of the rectangle get rounded.
    expectRectangle(
      picture,
      { x: width * 0.25, y: height * 0.25, width: width / 2, height: height / 2 },
      3,
    );
    Scripting.scriptEvent('windowExported');

    await open();
    overlay.selectTool('freehand');
    await input.moveTo([200, 260]);
    input.setButton('PRESSED');
    await input.moveTo([300, 340]);
    await waitForControls(100);
    ui.close(true);
    if (canvas._grab || model.visibleAnnotations.length > 0)
      throw new Error('The drawing outlived the screenshot UI');
    await waitForControls(255);
    input.setButton('RELEASED');
    await open();
    await drawRectangle([200, 260], [300, 340]);
    ui.close(true);
    Scripting.scriptEvent('drawingInterrupted');

    const finished = installTesseract(0);
    await open();
    ui._selectionButton.checked = true;
    const [x, y] = ui._areaSelector.getGeometry();
    await ocr.run();
    if (ocr.text !== 'Hello world' || !ocr._panel.visible)
      throw new Error(`The recognized text is "${ocr.text}"`);
    if (canvas._ocrWords[0].x !== x + 10 || canvas._ocrWords[0].y !== y + 20)
      throw new Error('The recognized words are not over the image');

    ui._screenButton.checked = true;
    if (ocr.text || ocr._panel.visible) throw new Error('The recognized text outlived its image');
    await ocr.run();
    ocr._panel.get_allocation_box();
    const panelArea = ocr._panel.get_transformed_extents();
    for (const control of [toolbar, ui._panel]) {
      const [covered] = panelArea.intersection(control.get_transformed_extents());
      if (covered) throw new Error(`The recognized text covers ${control}`);
    }
    finished.delete(null);
    ui.close(true);
    if (ocr.text || ocr._panel.visible || canvas._ocrWords.length > 0)
      throw new Error('The recognized text outlived the screenshot UI');

    installTesseract(1);
    await open();
    const recognition = ocr.run();
    await waitForTiming(500, 'grace for Tesseract to start');
    ui.close(true);
    await recognition;
    await waitForTiming(1000, 'cross the deadline of Tesseract');
    if (finished.query_exists(null)) throw new Error('Tesseract outlived the screenshot UI');
    const [notification] = Main.messageTray
      .getSources()
      .flatMap((source) => source.notifications)
      .filter(({ title }) => title.includes('OCR'));
    if (notification) throw new Error(`Cancelling notified: ${notification.body}`);
    Scripting.scriptEvent('recognitionCancelled');

    await open();
    const tooltip = findTooltip(ui, ocr._button);
    ocr._button.set_hover(true);
    await waitForFrame(() => tooltip.mapped, 'the tooltip to open');
    overlay.selectTool('freehand');
    await input.moveTo([200, 260]);
    input.setButton('PRESSED');
    await input.moveTo([300, 340]);
    await waitForControls(100);
    settings.set_boolean('module-capture-tools', false);
    await waitForModuleState(settings, 'module-capture-tools', 'capture-tools', false);
    if (global.stage.get_grab_actor() !== ui) throw new Error('The drawing kept the pointer');
    if (ui.get_children().includes(tooltip)) throw new Error('The tooltip outlived its button');
    await waitForFrame(
      () => ui._panel.opacity === 255 && ui._closeButton.opacity === 255,
      'the controls of the Shell to reappear',
    );
    input.setButton('RELEASED');
    Scripting.scriptEvent('disabledInUse');
  } finally {
    ui.close(true);
    interfaceSettings.reset('enable-hot-corners');
    await Scripting.destroyTestWindows();
  }
}

function setSelection(ui, { x, y, width, height }) {
  const selector = ui._areaSelector;
  [selector._startX, selector._startY] = [x, y];
  [selector._lastX, selector._lastY] = [x + width - 1, y + height - 1];
  selector._updateSelectionRect();
  selector.emit('drag-ended');
}

/** Installs a Tesseract that takes some seconds, and returns the file it leaves when it ends. */
function installTesseract(seconds) {
  const directory = GLib.build_filenamev([GLib.get_tmp_dir(), 'aurora-tesseract']);
  const finished = GLib.build_filenamev([directory, 'finished']);
  const program = GLib.build_filenamev([directory, 'tesseract']);
  const word = (number, left, text) =>
    `5\\t1\\t1\\t1\\t1\\t${number}\\t${left}\\t20\\t30\\t12\\t96\\t${text}\\n`;
  GLib.mkdir_with_parents(directory, 0o755);
  GLib.file_set_contents_full(
    program,
    `#!/bin/sh
if [ "$1" = --list-langs ]; then echo Languages; echo eng; exit; fi
cat > /dev/null
sleep ${seconds}
touch ${finished}
printf '${word(1, 10, 'Hello')}${word(2, 45, 'world')}'
`,
    GLib.FileSetContentsFlags.NONE,
    0o755,
  );
  if (!GLib.getenv('PATH').startsWith(directory))
    GLib.setenv('PATH', `${directory}:${GLib.getenv('PATH')}`, true);
  return Gio.File.new_for_path(finished);
}

/** Checks the colors on both sides of each edge, at some distance from it. */
function expectRectangle(picture, { x, y, width, height }, distance) {
  const pixels = picture.get_pixels();
  const isRed = (column, row) => {
    const start = Math.round(row) * picture.rowstride + Math.round(column) * picture.n_channels;
    return pixels.slice(start, start + 3).join() === RED;
  };
  const [centerX, centerY] = [x + width / 2, y + height / 2];
  const inside = [
    [x + distance, centerY],
    [x + width - 1 - distance, centerY],
    [centerX, y + distance],
    [centerX, y + height - 1 - distance],
  ];
  const outside = [
    [x - 1 - distance, centerY],
    [x + width + distance, centerY],
    [centerX, y - 1 - distance],
    [centerX, y + height + distance],
  ];
  if (!inside.every((point) => isRed(...point)) || outside.some((point) => isRed(...point)))
    throw new Error(`The rectangle is out of place in the ${picture.width}px wide image`);
}

export function script_drawingFollowsPointer() {
  return true;
}

export function script_textUsesKeyboard() {
  return true;
}

export function script_areaExported() {
  return true;
}

export function script_windowExported() {
  return true;
}

export function script_drawingInterrupted() {
  return true;
}

export function script_recognitionCancelled() {
  return true;
}

export function script_disabledInUse() {
  return true;
}
