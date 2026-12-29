import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import type { Button } from 'resource:///org/gnome/shell/ui/panelMenu.js';

/**
 * Destroys a button of the top bar.
 *
 * The top bar keeps its handler for the menu of each button that it ever had, and the menu with it.
 * That handler has to hear the menu close, or notifications would stay blocked.
 */
export function destroyPanelButton(button: Button): void {
  button.destroy();
  button.menu.disconnectObject(Main.panel);
}
