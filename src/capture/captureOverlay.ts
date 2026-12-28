import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import type { ScreenshotUI } from 'resource:///org/gnome/shell/ui/screenshot.js';
import { AnnotationCanvas } from '~/capture/annotationCanvas.ts';
import { AnnotationModel, type AnnotationTool, type Point } from '~/capture/annotationModel.ts';
import { CaptureOcrSession } from '~/capture/captureOcrSession.ts';
import { CaptureToolbar } from '~/capture/captureToolbar.ts';
import {
  captureAnnotatedScreenshot,
  getCaptureTarget,
  type CaptureTarget,
} from '~/capture/screenshotCapture.ts';
import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { logger } from '~/core/logger.ts';
import { overrideMethod } from '~/core/overrideMethod.ts';
import type { SettingsManager } from '~/core/settings.ts';
import { gettext as _ } from '~/shared/i18n.ts';

const COLOR_KEY = 'capture-tools-color';
const WIDTH_KEY = 'capture-tools-stroke-width';
const OCR_ENABLED_KEY = 'capture-tools-ocr-enabled';

/** The Shell's private `UIMode.SCREENSHOT_ONLY`, for screenshots requested by applications. */
const SCREENSHOT_ONLY = 2;

/** The annotation tools and the text recognition added to the screenshot UI of the Shell. */
export class CaptureOverlay {
  readonly model = new AnnotationModel();
  readonly toolbar: CaptureToolbar;
  readonly ocr: CaptureOcrSession;

  private readonly _canvas: AnnotationCanvas;
  private _textEntry: St.Entry | null = null;

  constructor(
    private readonly _scope: LifecycleScope,
    private readonly _ui: ScreenshotUI,
    private readonly _settings: SettingsManager,
  ) {
    this.model.color = _settings.getString(COLOR_KEY);
    this.model.width = _settings.getInt(WIDTH_KEY);

    this.toolbar = new CaptureToolbar(_ui, this.model, this);
    _scope.onDispose(() => this.toolbar.destroy());
    _ui._primaryMonitorBin.add_child(this.toolbar);

    this._canvas = new AnnotationCanvas(this.model, {
      requestText: (point) => this._editText(point),
      drawingChanged: (drawing) => this.fadeControls(drawing),
    });
    // Cancels a drawing in progress, which brings the controls back.
    _scope.onDispose(() => this._canvas.destroy());
    _ui.insert_child_below(this._canvas, _ui._primaryMonitorBin);

    this.ocr = new CaptureOcrSession(_scope, _ui, this._canvas, this.toolbar, _settings);
    _scope.onDispose(() => this._discardText());

    this._followUi();
    this._addShortcuts();
    this._overrideSave();
    this.selectTool('select');
    this._sync();
  }

  selectTool(tool: AnnotationTool): void {
    this._commitText();
    this.model.setTool(tool);
    this.toolbar.sync();
    this._canvas.reactive = tool !== 'select';
  }

  selectColor(color: string): void {
    this.model.color = color;
    this._settings.setString(COLOR_KEY, color);
    this.toolbar.sync();
  }

  setWidth(width: number): void {
    this.model.width = width;
    this._settings.setInt(WIDTH_KEY, width);
  }

  undo(): void {
    this._discardText();
    this.model.undo();
    this._canvas.queue_repaint();
  }

  clear(): void {
    this._discardText();
    this.model.clear();
    this._canvas.queue_repaint();
  }

  /** Shows what is behind the controls while the pointer drags something over the screenshot. */
  fadeControls(faded: boolean): void {
    for (const control of [this.toolbar, this._ui._panel, this._ui._closeButton]) {
      control.ease({
        opacity: faded ? 100 : 255,
        duration: 200,
        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
      });
    }
  }

  reset(): void {
    this.clear();
    this.ocr.clear();
    this.selectTool('select');
    this.toolbar.resetPosition();
  }

  private _followUi(): void {
    // The Shell closes other modals right before it shows the UI, once it knows the mode.
    this._scope.connect(Main.layoutManager, 'system-modal-opened', () => this._sync());
    this._scope.connect(this._ui._shotButton, 'notify::checked', () => this._sync());
    this._scope.connect(this._ui, 'closed', () => this.reset());

    this._scope.connect(this._ui._castButton, 'notify::checked', () => {
      if (this._ui._castButton.checked) this._ui._showPointerButton.checked = true;
    });

    for (const button of [
      this._ui._selectionButton,
      this._ui._screenButton,
      this._ui._windowButton,
    ]) {
      this._scope.connect(button, 'notify::checked', () => {
        this.ocr.clear();
        this.toolbar.queue_relayout();
      });
    }

    this._scope.connect(this._ui._areaSelector, 'drag-started', () => {
      this.ocr.clear();
      this.fadeControls(true);
    });
    this._scope.connect(this._ui._areaSelector, 'drag-ended', () => {
      this.fadeControls(false);
      this.toolbar.queue_relayout();
    });

    // The Shell adds the selectors of the new monitors above the canvas.
    this._scope.connect(Main.layoutManager, 'monitors-changed', () =>
      this._ui.set_child_below_sibling(this._canvas, this._ui._primaryMonitorBin),
    );
  }

  private _addShortcuts(): void {
    const keys = new Clutter.KeyController();
    keys.connect('key-press', () => {
      const [, symbol] = keys.get_key();
      const [, pressed, latched] = keys.get_state();
      if (!((pressed | latched) & Clutter.ModifierType.CONTROL_MASK))
        return Clutter.EVENT_PROPAGATE;

      switch (symbol) {
        case Clutter.KEY_z:
        case Clutter.KEY_Z:
          this.undo();
          return Clutter.EVENT_STOP;
        case Clutter.KEY_e:
        case Clutter.KEY_E:
          void this.ocr.run();
          return Clutter.EVENT_STOP;
        default:
          return Clutter.EVENT_PROPAGATE;
      }
    });
    this._ui.add_action(keys);
    this._scope.onDispose(() => this._ui.remove_action(keys));
  }

  private _overrideSave(): void {
    overrideMethod(this._scope, this._ui, '_saveScreenshot', (original) => async () => {
      this._commitText();
      const target =
        this.toolbar.visible && this.model.annotations.length > 0
          ? getCaptureTarget(this._ui)
          : null;
      // The Shell keeps its UI open until this ends, so it does not wait for the image.
      if (target) void this._save(target);
      else await original.call(this._ui);
    });
  }

  private async _save(target: CaptureTarget): Promise<void> {
    try {
      const file = await captureAnnotatedScreenshot(this._ui, target, this.model.annotations);
      if (file) this._ui.emit('screenshot-taken', file);
    } catch (error) {
      logger.warn(`[CaptureTools] Annotated screenshot export failed: ${String(error)}`);
      Main.notify(_('Screenshot failed'), _('Could not export the annotated screenshot'));
    }
  }

  private _sync(): void {
    const visible = this._ui._shotButton.checked && this._ui._currentMode !== SCREENSHOT_ONLY;
    this.toolbar.visible = visible;
    this._canvas.visible = visible;
    this.ocr.setVisible(visible && this._settings.getBoolean(OCR_ENABLED_KEY));
  }

  private _editText(point: Point): void {
    this._commitText();

    const entry = new St.Entry({
      style_class: 'capture-tools-text-entry',
      hint_text: _('Type annotation text'),
      x: Math.round(point.x),
      y: Math.round(point.y),
      width: 240,
      height: 38,
    });
    entry.clutter_text.connect('activate', () => this._commitText());
    entry.clutter_text.connect('key-focus-out', () => this._commitText());
    this._ui.insert_child_above(entry, this._canvas);
    this._textEntry = entry;
    entry.grab_key_focus();
  }

  private _commitText(): void {
    if (!this._textEntry) return;

    const { x, y, text } = this._textEntry;
    this._discardText();
    this.model.addText({ x, y }, text);
    this._canvas.queue_repaint();
  }

  private _discardText(): void {
    // Destroying the entry takes its focus, which would commit the text.
    const entry = this._textEntry;
    this._textEntry = null;
    entry?.destroy();
  }
}
