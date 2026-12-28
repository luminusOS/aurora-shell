import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import type { ScreenshotUI } from 'resource:///org/gnome/shell/ui/screenshot.js';
import type { AnnotationCanvas } from '~/capture/annotationCanvas.ts';
import { placeOcrPanel } from '~/capture/capturePlacement.ts';
import { iconButton, type CaptureToolbar } from '~/capture/captureToolbar.ts';
import { getMonitorFor } from '~/capture/captureToolbarPositioner.ts';
import {
  buildWebSearchUri,
  chooseOcrLanguages,
  parseTesseractTsv,
  type OcrResult,
} from '~/capture/ocrLogic.ts';
import { encodeCaptureTarget, getCaptureTarget } from '~/capture/screenshotCapture.ts';
import { listOcrLanguages, recognizeText } from '~/capture/tesseract.ts';
import { callAsync } from '~/core/callAsync.ts';
import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { logger } from '~/core/logger.ts';
import type { SettingsManager } from '~/core/settings.ts';
import { getStageRectangle, type Rectangle } from '~/shared/geometry.ts';
import { gettext as _ } from '~/shared/i18n.ts';
import { Tooltip } from '~/shared/ui/tooltip.ts';

const LANGUAGES_KEY = 'capture-tools-ocr-languages';
const WEB_SEARCH_ENGINE_KEY = 'capture-tools-web-search-engine';

/** Recognizes the text of the selected image, and offers to copy it or search for it. */
export class CaptureOcrSession {
  private readonly _button: St.Button;
  private readonly _panel: St.BoxLayout;
  private readonly _probe = new Gio.Cancellable();
  private _recognition: Gio.Cancellable | null = null;
  private _visible = false;
  private _languages: readonly string[] = [];
  private _text = '';

  constructor(
    scope: LifecycleScope,
    private readonly _ui: ScreenshotUI,
    private readonly _canvas: AnnotationCanvas,
    private readonly _toolbar: CaptureToolbar,
    private readonly _settings: SettingsManager,
  ) {
    this._button = new St.Button({
      style_class: 'screenshot-ui-show-pointer-button capture-tools-native-ocr-button',
      icon_name: 'scanner-symbolic',
      accessible_name: _('Extract text'),
      can_focus: true,
    });
    scope.onDispose(() => this._button.destroy());
    this._button.connect('clicked', () => void this.run());
    _ui._showPointerButtonContainer.insert_child_below(this._button, _ui._showPointerButton);
    _ui.add_child(new Tooltip(this._button, _('Extract text')));

    this._panel = new St.BoxLayout({
      style_class: 'screenshot-ui-panel capture-tools-ocr-panel',
      reactive: true,
      visible: false,
    });
    scope.onDispose(() => this._panel.destroy());
    _ui.add_child(this._panel);
    this._addAction('edit-copy-symbolic', _('Copy text'), 'copy', () => this.copy());
    this._addAction(
      'system-search-symbolic',
      _('Search the web'),
      'search',
      () => void this.search(),
    );

    scope.onDispose(() => {
      this._probe.cancel();
      this.clear();
    });
    this._syncButton();
    void this._findLanguages();
  }

  get text(): string {
    return this._text;
  }

  /** The languages found when the session started, and updated by each recognition. */
  get languages(): readonly string[] {
    return this._languages;
  }

  set languages(languages: readonly string[]) {
    this._languages = languages;
    this._syncButton();
  }

  get searchUri(): string {
    return buildWebSearchUri(this._text, this._settings.getString(WEB_SEARCH_ENGINE_KEY));
  }

  get panel(): St.BoxLayout {
    return this._panel;
  }

  setVisible(visible: boolean): void {
    this._visible = visible;
    this._syncButton();
    if (!visible) this.clear();
  }

  async run(): Promise<void> {
    if (!this._visible || this._recognition) return;

    const target = getCaptureTarget(this._ui);
    if (!target) return;

    this.clear();
    const cancellable = new Gio.Cancellable();
    this._recognition = cancellable;
    try {
      this.languages = await listOcrLanguages(cancellable);
      if (this._languages.length === 0) {
        Main.notify(_('OCR unavailable'), _('Tesseract OCR and language data are not installed'));
        return;
      }

      const languages = chooseOcrLanguages(
        this._settings.getString(LANGUAGES_KEY),
        GLib.get_language_names(),
        this._languages,
      );
      const png = await encodeCaptureTarget(target);
      const output = await recognizeText(png, languages, cancellable);

      const { area, geometry } = target;
      const result = parseTesseractTsv(output, geometry[2] / area.width, area);
      if (result.text) this.showResult(result, area);
      else Main.notify(_('OCR'), _('No text found in the screenshot'));
    } catch (error) {
      if (cancellable.is_cancelled()) return;

      logger.warn(`[CaptureTools] OCR failed: ${String(error)}`);
      Main.notify(_('OCR failed'), _('Text recognition failed'));
    } finally {
      if (this._recognition === cancellable) this._recognition = null;
    }
  }

  showResult({ text, words }: OcrResult, area: Rectangle): void {
    this._text = text;
    this._canvas.setOcrWords(words);
    this._panel.show();

    const [, , width, height] = this._panel.get_preferred_size();
    const { x, y } = placeOcrPanel(
      { width, height },
      area,
      getMonitorFor(area),
      getStageRectangle(this._toolbar),
      getStageRectangle(this._ui._panel),
    );
    this._panel.set_position(x, y);
  }

  copy(): void {
    const clipboard = St.Clipboard.get_default();
    clipboard.set_text(St.ClipboardType.CLIPBOARD, this._text);
    clipboard.set_text(St.ClipboardType.PRIMARY, this._text);
    this._panel.hide();
    Main.notify(_('OCR'), _('Recognized text copied'));
  }

  async search(): Promise<void> {
    const context = global.create_app_launch_context(global.get_current_time(), -1);
    this._panel.hide();
    try {
      await callAsync(
        (callback) =>
          Gio.app_info_launch_default_for_uri_async(this.searchUri, context, null, callback),
        (result) => Gio.app_info_launch_default_for_uri_finish(result),
      );
      this._ui.close(true);
    } catch (error) {
      logger.warn(`[CaptureTools] Could not open OCR web search: ${String(error)}`);
      Main.notifyError(_('OCR'), _('Could not open the web search'));
    }
  }

  clear(): void {
    this._recognition?.cancel();
    this._recognition = null;
    this._text = '';
    this._canvas.setOcrWords([]);
    this._panel.hide();
  }

  private async _findLanguages(): Promise<void> {
    try {
      const languages = await listOcrLanguages(this._probe);
      if (!this._probe.is_cancelled()) this.languages = languages;
    } catch (error) {
      if (!this._probe.is_cancelled())
        logger.warn(`[CaptureTools] Tesseract probe failed: ${String(error)}`);
    }
  }

  private _syncButton(): void {
    this._button.visible = this._visible && this._languages.length > 0;
  }

  private _addAction(icon: string, label: string, name: string, callback: () => void): void {
    const button = iconButton(icon, label, `capture-tools-ocr-${name}-button`);
    button.connect('clicked', callback);
    this._panel.add_child(button);
    this._ui.add_child(new Tooltip(button, label));
  }
}
