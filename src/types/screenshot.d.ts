declare module 'resource:///org/gnome/shell/ui/screenshot.js' {
  import type Clutter from '@girs/clutter-51';
  import type Cogl from '@girs/cogl-51';
  import type Gio from '@girs/gio-2.0';
  import type St from '@girs/st-51';

  export type Geometry = [x: number, y: number, width: number, height: number];

  export class Tooltip extends St.Label {
    protected _widget: St.Widget;

    constructor(widget: St.Widget, params?: Partial<St.Label.ConstructorProps>);
    open(): void;
    close(): void;
  }

  /** Copies and saves the image like any other screenshot. Coordinates are in texture pixels. */
  export function captureScreenshot(
    texture: Cogl.Texture,
    geometry: Geometry | null,
    scale: number,
    cursor: { texture: Cogl.Texture | null; x: number; y: number; scale: number } | null,
  ): Promise<Gio.File | undefined>;

  interface WindowSelectorWindow extends St.Button {
    readonly bufferScale: number;
    readonly child: Clutter.Actor & { _actor: Clutter.Actor };
    /** Position of the pointer relative to the window, in logical pixels. */
    readonly cursorPoint: { x: number; y: number };
    readonly windowContent: Clutter.TextureContent | null;
    /** Returns nothing unless the pointer is over the window. */
    getCursorTexture(): Clutter.Content | null | undefined;
  }

  interface WindowSelector extends St.Widget {
    windows(): WindowSelectorWindow[];
  }

  /** `Main.screenshotUI`, with the private members Aurora relies on. */
  export interface ScreenshotUI extends St.Widget {
    emit: St.Widget['emit'] & ((signal: 'screenshot-taken', file: Gio.File) => void);
    _areaSelector: St.Widget & { getGeometry(): Geometry };
    _castButton: St.Button;
    _closeButton: St.Button;
    _currentMode: number;
    _cursor: St.Widget;
    _panel: St.BoxLayout;
    _primaryMonitorBin: St.Widget;
    _scale: number;
    _screenButton: St.Button;
    _selectionButton: St.Button;
    _shotButton: St.Button;
    _showPointerButton: St.Button;
    _showPointerButtonContainer: St.BoxLayout;
    _stageScreenshot: St.Widget;
    _windowButton: St.Button;
    _windowSelectors: WindowSelector[];

    open(mode?: number): Promise<void>;
    close(instantly?: boolean): void;
    _getSelectedGeometry(rescale: boolean): Geometry;
  }
}
