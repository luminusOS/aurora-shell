import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';
import { drawAnnotations, drawOcrWords } from '~/capture/annotationDrawing.ts';
import type { AnnotationModel, Point } from '~/capture/annotationModel.ts';
import type { Rectangle } from '~/shared/geometry.ts';

type CanvasCallbacks = {
  requestText(point: Point): void;
  drawingChanged(drawing: boolean): void;
};

/** Covers the screenshot with its annotations. While reactive, the pointer uses the chosen tool. */
export class AnnotationCanvas extends St.DrawingArea {
  static {
    GObject.registerClass(this);
  }

  private _ocrWords: readonly Rectangle[] = [];
  private _grab: Clutter.Grab | null = null;

  constructor(
    private readonly _model: AnnotationModel,
    private readonly _callbacks: CanvasCallbacks,
  ) {
    super({ style_class: 'capture-tools-canvas', x_expand: true, y_expand: true });

    const gesture = new Clutter.PanGesture({
      begin_threshold: 0,
      required_button: Clutter.BUTTON_PRIMARY,
    });
    gesture.connect('recognize', () => {
      const { x, y } = gesture.get_centroid_abs();
      if (_model.tool === 'text') _callbacks.requestText({ x, y });
      else if (_model.begin({ x, y })) this._startDrawing();
      this.queue_repaint();
    });
    gesture.connect('pan-update', () => {
      const { x, y } = gesture.get_centroid_abs();
      _model.update({ x, y });
      this.queue_repaint();
    });
    gesture.connect('end', () => {
      _model.finish();
      this._stopDrawing();
    });
    gesture.connect('cancel', () => {
      _model.cancel();
      this._stopDrawing();
    });
    this.add_action(gesture);
  }

  setOcrWords(words: readonly Rectangle[]): void {
    this._ocrWords = words;
    this.queue_repaint();
  }

  override vfunc_repaint(): void {
    const cr = this.get_context();
    drawAnnotations(cr, this._model.visibleAnnotations);
    drawOcrWords(cr, this._ocrWords);
    cr.$dispose();
  }

  private _startDrawing(): void {
    this._grab = global.stage.grab(this);
    this._callbacks.drawingChanged(true);
  }

  private _stopDrawing(): void {
    this._grab?.dismiss();
    this._grab = null;
    this._callbacks.drawingChanged(false);
    this.queue_repaint();
  }
}
