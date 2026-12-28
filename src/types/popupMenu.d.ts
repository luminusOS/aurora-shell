import type Clutter from '@girs/clutter-51';
import type Gio from '@girs/gio-2.0';
import type { PopupMenuItem } from '@girs/gnome-shell/ui/popupMenu';

declare module '@girs/gnome-shell/ui/popupMenu' {
  interface PopupMenuBase {
    /** `@girs` declares the base class, which has no label to change. */
    addAction(title: string, callback: () => void, icon?: Gio.Icon): PopupMenuItem;
  }

  interface PopupMenu {
    /** Before 51 it only took the animation, as `@girs` declares. */
    open(params: { triggerEvent: Clutter.Event | null }): boolean;
  }
}
