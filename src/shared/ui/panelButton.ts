import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import type { Button } from 'resource:///org/gnome/shell/ui/panelMenu.js';

/**
 * Destroys a button of the top bar.
 *
 * The top bar keeps its handler for the menu of each button that it ever had, and the menu with it.
 */
export function destroyPanelButton(button: Button): void {
  button.menu.disconnectObject(Main.panel);
  button.destroy();
}
