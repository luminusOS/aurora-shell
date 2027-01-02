import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { logger } from '~/core/logger.ts';
import { followSettings } from '~/core/settings.ts';
import { Module } from '~/module.ts';
import { readRecentItems } from '~/panel/auroraRecentItems.ts';
import { parseCustomCommand, type CustomMenuCommand } from '~/panel/customCommand.ts';
import { parseCustomCommandLine, runCommandLine } from '~/panel/customCommandLine.ts';
import { gettext as _ } from '~/shared/i18n.ts';
import { loadIcon } from '~/shared/icons.ts';
import { destroyPanelButton } from '~/shared/ui/panelButton.ts';

const MENU_ICON_KEY = 'aurora-menu-icon';
const HIDE_ACTIVITIES_KEY = 'aurora-menu-hide-activities';
const APP_STORE_COMMAND_KEY = 'aurora-menu-app-store-command';
const CUSTOM_ITEMS_KEY = 'aurora-menu-custom-items';
const CUSTOM_ENABLED_KEY = 'aurora-menu-custom-item-enabled';
const CUSTOM_LABEL_KEY = 'aurora-menu-custom-item-label';
const CUSTOM_COMMAND_KEY = 'aurora-menu-custom-item-command';

const RECENT_LIMIT = 10;
const DEFAULT_ICON = 'aurora-shell-menu-symbolic';
const MENU_ICONS: Record<string, string> = {
  aurora: DEFAULT_ICON,
  gnome: 'start-here-symbolic',
  luminus: 'luminus-os-symbolic',
};
const EXTENSION_APPS = ['org.gnome.Extensions.desktop', 'com.mattjakeman.ExtensionManager.desktop'];
const SOFTWARE_APPS = ['io.github.kolunmi.Bazaar.desktop', 'org.gnome.Software.desktop'];

/** Adds a menu of shortcuts to the start of the panel. */
export class AuroraMenu extends Module {
  override enable(): void {
    const { settings } = this.context;

    const button = new PanelMenu.Button(0, 'Aurora Menu');
    this.scope.onDispose(() => destroyPanelButton(button));
    button.add_style_class_name('aurora-menu-button');
    const icon = new St.Icon({ style_class: 'system-status-icon aurora-menu-panel-icon' });
    followSettings(this.scope, settings, [MENU_ICON_KEY], () => {
      icon.gicon = loadIcon(MENU_ICONS[settings.getString(MENU_ICON_KEY)] || DEFAULT_ICON);
    });
    button.add_child(icon);
    this._fillMenu(button.menu as PopupMenu.PopupMenu);
    Main.panel.addToStatusArea('aurora-menu', button, 0, 'left');

    const activities = Main.panel.statusArea.activities?.container;
    if (!activities) return;

    followSettings(this.scope, settings, [HIDE_ACTIVITIES_KEY], () => {
      activities.visible = !settings.getBoolean(HIDE_ACTIVITIES_KEY);
    });
    this.scope.onDispose(() => activities.show());
  }

  override disable(): void {
    this.scope.dispose();
  }

  private _fillMenu(menu: PopupMenu.PopupMenu): void {
    const { settings } = this.context;
    const add = (item: PopupMenu.PopupBaseMenuItem, key: string) => {
      menu.addMenuItem(item);
      followSettings(this.scope, settings, [key], () => {
        item.visible = settings.getBoolean(key);
      });
    };
    const addAction = (key: string, title: string, iconName: string, launch: () => void) => {
      const item = new PopupMenu.PopupImageMenuItem(title, iconName);
      item.connect('activate', () => tryLaunch(launch));
      add(item, key);
    };
    // The Shell hides the ones that would separate nothing.
    const addSeparator = () => menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

    menu.actor.add_style_class_name('aurora-menu');
    menu.setSourceAlignment(0);

    addAction('aurora-menu-show-about', _('About This PC'), 'help-about-symbolic', () =>
      openApp('gnome-about-panel.desktop'),
    );
    addSeparator();

    addAction('aurora-menu-show-home', _('Home Folder'), 'user-home-symbolic', () =>
      openFolder(GLib.get_home_dir()),
    );
    addAction('aurora-menu-show-downloads', _('Downloads'), 'folder-download-symbolic', () =>
      openFolder(
        GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD) || GLib.get_home_dir(),
      ),
    );
    add(createRecentItems(this.scope, menu), 'aurora-menu-show-recent-items');
    addSeparator();

    addAction('aurora-menu-show-settings', _('System Settings'), 'emblem-system-symbolic', () =>
      openApp('org.gnome.Settings.desktop'),
    );
    addAction(
      'aurora-menu-show-software',
      _('Software'),
      'system-software-install-symbolic',
      () => {
        const command = settings.getString(APP_STORE_COMMAND_KEY).trim();
        if (!command) {
          openApp(...SOFTWARE_APPS);
          return;
        }
        const parsed = parseCustomCommandLine(command);
        if (!parsed) throw new Error(`Invalid software command: ${command}`);
        runCommandLine(parsed);
      },
    );
    addAction('aurora-menu-show-extensions', _('Extensions'), 'application-x-addon-symbolic', () =>
      openApp(...EXTENSION_APPS),
    );
    addSeparator();

    this._addCustomItems(menu);
  }

  private _addCustomItems(menu: PopupMenu.PopupMenu): void {
    const section = new PopupMenu.PopupMenuSection();
    menu.addMenuItem(section);
    const keys = [CUSTOM_ITEMS_KEY, CUSTOM_ENABLED_KEY, CUSTOM_LABEL_KEY, CUSTOM_COMMAND_KEY];
    followSettings(this.scope, this.context.settings, keys, () => {
      section.removeAll();
      for (const { label, command } of this._readCustomCommands()) {
        const commandLine = parseCustomCommandLine(command);
        if (!commandLine) continue;

        section.addAction(
          label,
          () => tryLaunch(() => runCommandLine(commandLine)),
          Gio.ThemedIcon.new('application-x-executable-symbolic'),
        );
      }
    });
  }

  private _readCustomCommands(): CustomMenuCommand[] {
    const { settings } = this.context;
    const commands = settings
      .getStrv(CUSTOM_ITEMS_KEY)
      .map(parseCustomCommand)
      .filter((command) => command !== null);
    if (commands.length > 0 || !settings.getBoolean(CUSTOM_ENABLED_KEY)) return commands;

    // Before there was a list, the settings had a single command.
    const label = settings.getString(CUSTOM_LABEL_KEY).trim();
    const command = settings.getString(CUSTOM_COMMAND_KEY).trim();
    return label && command ? [{ label, command }] : [];
  }
}

function createRecentItems(
  scope: LifecycleScope,
  parent: PopupMenu.PopupMenu,
): PopupMenu.PopupSubMenuMenuItem {
  const cancellable = new Gio.Cancellable();
  scope.onDispose(() => cancellable.cancel());
  const item = new PopupMenu.PopupSubMenuMenuItem(_('Recent Items'), true);
  item.icon!.icon_name = 'document-open-recent-symbolic';

  const update = async () => {
    const recent = await readRecentItems(RECENT_LIMIT, cancellable);
    if (cancellable.is_cancelled()) return;

    item.menu.removeAll();
    if (recent.length === 0) item.menu.addAction(_('No recent items'), () => {}).sensitive = false;
    for (const { uri, title } of recent) {
      const iconName = uri.startsWith('file:') ? 'text-x-generic-symbolic' : 'emblem-web-symbolic';
      const { label } = item.menu.addAction(
        title,
        () => tryLaunch(() => openUri(uri), _('Could not open the selected recent item.')),
        Gio.ThemedIcon.new(iconName),
      );
      label.clutter_text.ellipsize = Pango.EllipsizeMode.MIDDLE;
    }
  };
  parent.connect('open-state-changed', (_menu, isOpen) => {
    if (isOpen && item.visible) void update();
  });
  return item;
}

function tryLaunch(
  launch: () => void,
  message = _('Could not launch the selected command.'),
): void {
  Main.overview.hide();
  try {
    launch();
  } catch (error) {
    logger.warn(message, { prefix: 'AuroraMenu' }, error);
    Main.notifyError(_('Aurora Menu'), message);
  }
}

/** Opens the first of the applications that is installed. */
function openApp(...ids: string[]): void {
  const appSystem = Shell.AppSystem.get_default();
  const app = ids.map((id) => appSystem.lookup_app(id)).find((found) => found !== null);
  if (!app) throw new Error(`None of these applications is installed: ${ids.join(', ')}`);

  app.activate();
}

function openUri(uri: string): void {
  Gio.AppInfo.launch_default_for_uri(uri, global.create_app_launch_context(0, -1));
}

function openFolder(path: string): void {
  openUri(GLib.filename_to_uri(path, null));
}
