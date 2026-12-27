import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';
import type { ScreenshotUI } from 'resource:///org/gnome/shell/ui/screenshot.js';
import { Slider } from 'resource:///org/gnome/shell/ui/slider.js';
import type { AnnotationModel, AnnotationTool } from '~/capture/annotationModel.ts';
import { CaptureToolbarPositioner } from '~/capture/captureToolbarPositioner.ts';
import { gettext as _ } from '~/shared/i18n.ts';
import { createIcon } from '~/shared/icons.ts';

export const CAPTURE_COLORS = [
  '#ffffff',
  '#000000',
  '#e01b24',
  '#ff8800',
  '#ffdd00',
  '#44cc44',
  '#4488ff',
  '#aa44ff',
];

export const CAPTURE_TOOLS: ReadonlyArray<{ tool: AnnotationTool; icon: string; label: string }> = [
  { tool: 'select', icon: 'selection-opaque-3-symbolic', label: _('Selection') },
  { tool: 'pointer', icon: 'pointer-primary-click-symbolic', label: _('Pointer') },
  { tool: 'freehand', icon: 'document-edit-symbolic', label: _('Freehand') },
  { tool: 'rectangle', icon: 'square-outline-thick-symbolic', label: _('Rectangle') },
  { tool: 'solid-rectangle', icon: 'square-filled-symbolic', label: _('Solid rectangle') },
  { tool: 'highlighter', icon: 'marker-symbolic', label: _('Highlighter') },
  { tool: 'arrow', icon: 'arrow1-top-right-symbolic', label: _('Arrow') },
  { tool: 'text', icon: 'text-insert2-symbolic', label: _('Text') },
  { tool: 'stamp', icon: 'one-circle-symbolic', label: _('Numbered marker') },
];

const WIDTH_MIN = 1;
const WIDTH_MAX = 16;

type ToolbarActions = {
  selectTool(tool: AnnotationTool): void;
  selectColor(color: string): void;
  setWidth(width: number): void;
  undo(): void;
  clear(): void;
};

export class CaptureToolbar extends St.BoxLayout {
  static {
    GObject.registerClass(this);
  }

  private readonly _toolButtons = new Map<AnnotationTool, St.Button>();
  private readonly _colorButtons = new Map<string, St.Button>();
  readonly widthSlider: Slider;
  private readonly _positioner: CaptureToolbarPositioner;

  constructor(
    ui: ScreenshotUI,
    private readonly _model: AnnotationModel,
    private readonly _actions: ToolbarActions,
  ) {
    super({ style_class: 'screenshot-ui-panel capture-tools-toolbar', reactive: true });
    this._positioner = new CaptureToolbarPositioner(ui);
    this.add_constraint(this._positioner);
    this._addDragHandle();

    for (const { tool, icon, label } of CAPTURE_TOOLS) {
      const button = iconButton(icon, label, `capture-tools-tool-${tool}`);
      button.toggle_mode = true;
      button.connect('clicked', () => _actions.selectTool(tool));
      this._toolButtons.set(tool, button);
      this.add_child(button);
      if (tool === 'pointer') this._addSeparator();
    }
    this._addSeparator();

    for (const color of CAPTURE_COLORS) this._addColorButton(color);
    this._addSeparator();

    this.widthSlider = this._createWidthSlider();
    this.add_child(this.widthSlider);
    this._addSeparator();

    const undo = iconButton('edit-undo-symbolic', _('Undo'));
    undo.connect('clicked', () => _actions.undo());
    this.add_child(undo);

    const clear = iconButton('user-trash-symbolic', _('Clear annotations'));
    clear.connect('clicked', () => _actions.clear());
    this.add_child(clear);

    this.sync();
  }

  /** Shows which tool and color are selected. */
  sync(): void {
    for (const [tool, button] of this._toolButtons) button.checked = tool === this._model.tool;

    for (const [color, button] of this._colorButtons) {
      button.checked = color === this._model.color;
      button.style = button.checked ? `border-color: ${color};` : '';
    }
  }

  /** Follows the selected area, unless the user moves the toolbar. */
  resetPosition(): void {
    this._positioner.moveTo(null);
  }

  private _addDragHandle(): void {
    const handle = iconButton(
      'list-drag-handle-symbolic',
      _('Move toolbar'),
      'capture-tools-drag-handle',
    );
    const gesture = new Clutter.PanGesture({
      begin_threshold: 0,
      required_button: Clutter.BUTTON_PRIMARY,
    });
    let startX = 0;
    let startY = 0;
    let grab: Clutter.Grab | null = null;

    gesture.connect('recognize', () => {
      [startX, startY] = this.get_transformed_position();
      grab = global.stage.grab(handle);
      handle.set_cursor_type(Clutter.CursorType.GRABBING);
    });
    gesture.connect('pan-update', () => {
      const offset = gesture.get_accumulated_delta_abs();
      this._positioner.moveTo({ x: startX + offset.get_x(), y: startY + offset.get_y() });
    });
    const stop = () => {
      handle.set_cursor_type(Clutter.CursorType.INHERIT);
      grab?.dismiss();
      grab = null;
    };
    gesture.connect('end', stop);
    gesture.connect('cancel', stop);
    handle.add_action(gesture);
    this.add_child(handle);
  }

  private _addColorButton(color: string): void {
    const button = new St.Button({
      style_class: 'capture-tools-ring-button',
      accessible_name: `${_('Annotation color')}: ${color}`,
      child: new St.Widget({
        style_class: 'capture-tools-swatch',
        style: `background-color: ${color};`,
      }),
      toggle_mode: true,
      can_focus: true,
    });
    button.connect('clicked', () => this._actions.selectColor(color));
    this._colorButtons.set(color, button);
    this.add_child(button);
  }

  private _createWidthSlider(): Slider {
    const slider = new Slider((this._model.width - WIDTH_MIN) / (WIDTH_MAX - WIDTH_MIN));
    slider.add_style_class_name('capture-tools-width-slider');
    slider.accessible_name = _('Annotation width');
    slider.y_align = Clutter.ActorAlign.CENTER;
    slider.connect('notify::value', () =>
      this._actions.setWidth(Math.round(WIDTH_MIN + slider.value * (WIDTH_MAX - WIDTH_MIN))),
    );
    return slider;
  }

  private _addSeparator(): void {
    this.add_child(new St.Widget({ style_class: 'capture-tools-separator', y_expand: true }));
  }
}

export function iconButton(icon: string, label: string, styleClass = ''): St.Button {
  return new St.Button({
    style_class: `screenshot-ui-type-button capture-tools-button ${styleClass}`,
    child: createIcon(icon),
    accessible_name: label,
    can_focus: true,
  });
}
