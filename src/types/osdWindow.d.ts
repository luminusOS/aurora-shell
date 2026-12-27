declare module 'resource:///org/gnome/shell/ui/osdWindow.js' {
  import type Clutter from '@girs/clutter-51';
  import type St from '@girs/st-51';

  export class OsdWindow extends Clutter.Actor {
    _hbox: St.BoxLayout;
  }
}
