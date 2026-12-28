import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import type { CaptureOverlay } from '~/capture/captureOverlay.ts';
import { CAPTURE_COLORS, CAPTURE_TOOLS } from '~/capture/captureToolbar.ts';
import { CaptureTools } from '~/capture/captureTools.ts';
import type { Module } from '~/module.ts';
import { getStageRectangle } from '~/shared/geometry.ts';
import { action, type RuntimeAction } from './protocol.ts';

type Interaction = 'idle' | 'selection' | 'drawing';

export class CaptureToolsDevTool {
  readonly key = 'capture-tools';
  readonly title = 'Capture Tool';

  private _interaction: Interaction = 'idle';
  private _installedLanguages: readonly string[] | null = null;

  constructor(private readonly _getModule: (key: string) => Module | null) {}

  describe(): { details: string[]; actions: RuntimeAction[] } {
    const overlay = this._overlay;
    if (!overlay) return { details: ['Capture Tools disabled'], actions: [] };

    const state = this._readState(overlay);
    const { x, y, width, height } = state.toolbarGeometry;
    const { interaction, ocrAvailable, ocrAvailabilityOverridden, ocrHasResult } = state;
    return {
      details: [
        `${state.tool} · ${state.color} · ${state.width}px · opacity ${state.controlsOpacity} · OCR ${ocrAvailable ? 'on' : 'off'}`,
        `Toolbar ${x},${y} · ${width}×${height} · ${state.toolbarVisible ? 'visible' : 'hidden'} · ${interaction}`,
      ],
      actions: [
        action('openPreview', 'Open Preview', () => Main.screenshotUI.open()),
        action('reset', 'Reset', () => this.destroy()),
        action('capture-tool', `Tool: ${state.tool}`, () => this._cycleTool(overlay)),
        action('capture-color', `Color: ${state.color}`, () => this._cycleColor(overlay)),
        action('capture-width', `Width: ${state.width}`, () => this._cycleWidth(overlay)),
        action(
          'capture-interaction-selection',
          'Move Selection',
          () => this._toggleInteraction(overlay, 'selection'),
          false,
          interaction === 'selection',
        ),
        action(
          'capture-interaction-drawing',
          'Draw',
          () => this._toggleInteraction(overlay, 'drawing'),
          false,
          interaction === 'drawing',
        ),
        action(
          'capture-tesseract-on',
          'Tesseract On',
          () => this._simulateLanguages(overlay, ['eng']),
          false,
          ocrAvailabilityOverridden && ocrAvailable,
        ),
        action(
          'capture-tesseract-off',
          'Tesseract Off',
          () => this._simulateLanguages(overlay, []),
          false,
          ocrAvailabilityOverridden && !ocrAvailable,
        ),
        action('injectOcr', 'Inject OCR', () => this._injectOcr(overlay)),
        action('copyOcr', 'Copy OCR', () => overlay.ocr.copy(), !ocrHasResult),
        action('searchOcr', 'Search OCR', () => overlay.ocr.search(), !ocrHasResult),
        action('clearAnnotations', 'Clear Annotations', () => overlay.clear()),
      ],
    };
  }

  destroy(): void {
    const overlay = this._overlay;
    if (overlay && this._installedLanguages) overlay.ocr.languages = this._installedLanguages;
    overlay?.fadeControls(false);
    overlay?.reset();
    this._installedLanguages = null;
    this._interaction = 'idle';
  }

  get state() {
    const overlay = this._overlay;
    return overlay && this._readState(overlay);
  }

  private _readState({ model, ocr, toolbar }: CaptureOverlay) {
    return {
      captureVisible: Main.screenshotUI.visible,
      toolbarVisible: toolbar.visible,
      toolbarGeometry: getStageRectangle(toolbar),
      tool: model.tool,
      color: model.color,
      width: model.width,
      controlsOpacity: toolbar.opacity,
      interaction: this._interaction,
      ocrAvailable: ocr.languages.length > 0,
      ocrAvailabilityOverridden: this._installedLanguages !== null,
      ocrHasResult: ocr.text !== '',
      searchUri: ocr.searchUri,
    };
  }

  private get _overlay(): CaptureOverlay | null {
    const module = this._getModule('capture-tools');
    return module instanceof CaptureTools ? module.overlay : null;
  }

  private _cycleTool(overlay: CaptureOverlay): void {
    const current = CAPTURE_TOOLS.findIndex(({ tool }) => tool === overlay.model.tool);
    overlay.selectTool(CAPTURE_TOOLS[(current + 1) % CAPTURE_TOOLS.length]!.tool);
  }

  private _cycleColor(overlay: CaptureOverlay): void {
    const current = CAPTURE_COLORS.indexOf(overlay.model.color);
    overlay.selectColor(CAPTURE_COLORS[(current + 1) % CAPTURE_COLORS.length]!);
  }

  private _cycleWidth({ toolbar: { widthSlider } }: CaptureOverlay): void {
    widthSlider.value = widthSlider.value < 1 ? widthSlider.value + 0.25 : 0;
  }

  private _toggleInteraction(overlay: CaptureOverlay, interaction: Interaction): void {
    this._interaction = this._interaction === interaction ? 'idle' : interaction;
    overlay.fadeControls(this._interaction !== 'idle');
  }

  private _simulateLanguages({ ocr }: CaptureOverlay, languages: readonly string[]): void {
    this._installedLanguages ||= ocr.languages;
    ocr.languages = languages;
  }

  private _injectOcr({ ocr }: CaptureOverlay): void {
    const [x, y, width, height] = Main.screenshotUI._areaSelector.getGeometry();
    const words = [{ x: x + 18, y: y + 20, width: 240, height: 24 }];
    ocr.showResult({ text: 'Aurora simulated OCR result', words }, { x, y, width, height });
  }
}
