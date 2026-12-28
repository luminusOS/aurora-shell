import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import { gettext as _ } from '~/shared/i18n.ts';
import { destroyPanelButton } from '~/shared/ui/panelButton.ts';
import type { ExtensionContext } from '~/core/context.ts';
import { exportObject } from '~/core/exportObject.ts';
import { LifecycleScope } from '~/core/lifecycleScope.ts';
import type { Module } from '~/module.ts';
import { DEVTOOL_PATH, DEVTOOL_XML } from './protocol.ts';
import { MODULE_CATALOG } from '~/moduleCatalog.ts';
import { CalendarRemindersDevTool } from './calendarRemindersDevTool.ts';
import { CaptureToolsDevTool } from './captureToolsDevTool.ts';
import { ClipboardHistoryDevTool } from './clipboardHistoryDevTool.ts';
import { DockDevTool } from './dockDevTool.ts';
import { GeneralDevTool } from './generalDevTool.ts';
import { TrayIconsDevTool } from './trayIconsDevTool.ts';
import { WeatherClockDevTool } from './weatherClockDevTool.ts';

const DEVTOOL_INFO = Gio.DBusInterfaceInfo.new_for_xml(DEVTOOL_XML);

export class DevTool {
  private readonly _scope = new LifecycleScope();
  private readonly _tools;
  private _launchDeadline = 0;

  constructor(
    context: ExtensionContext,
    getModule: (key: string) => Module | null,
    versionName: string,
    private readonly _openPreferences: () => void,
  ) {
    this._tools = {
      general: new GeneralDevTool(
        versionName,
        () =>
          MODULE_CATALOG.filter((manifest) => context.settings.getBoolean(manifest.settingsKey))
            .length,
      ),
      capture: new CaptureToolsDevTool(getModule),
      dock: new DockDevTool(context.settings, getModule),
      clipboard: new ClipboardHistoryDevTool(getModule),
      tray: new TrayIconsDevTool(),
      weather: new WeatherClockDevTool(getModule),
      calendar: new CalendarRemindersDevTool(context.settings, getModule),
    };
  }

  enable(): void {
    const service = exportObject(this._scope, DEVTOOL_INFO, DEVTOOL_PATH, this);
    const title = _('Developer Tools');
    const indicator = new PanelMenu.Button(1, title, true);
    indicator.can_focus = false;
    indicator.reactive = false;
    this._scope.onDispose(() => destroyPanelButton(indicator));

    const launcher = new St.Button({
      can_focus: true,
      accessible_name: title,
      child: new St.Icon({
        icon_name: 'applications-engineering-symbolic',
        style_class: 'system-status-icon',
      }),
    });
    launcher.connect('clicked', () => {
      // Preferences may already be listening, or GNOME may still need to launch them.
      this._launchDeadline = GLib.get_monotonic_time() + 15 * GLib.USEC_PER_SEC;
      service.emit_signal('LaunchRequested', null);
      this._openPreferences();
    });
    indicator.add_child(launcher);
    Main.panel.addToStatusArea('aurora-devtool', indicator, 2, 'left');
  }

  disable(): void {
    this._scope.dispose();
    this._tools.capture.destroy();
    this._tools.tray.destroy();
    this._tools.weather.destroy();
    this._tools.calendar.destroy();
  }

  TakeLaunchRequest(): boolean {
    const requested = GLib.get_monotonic_time() < this._launchDeadline;
    this._launchDeadline = 0;
    return requested;
  }

  Describe(): string {
    return JSON.stringify(
      Object.values(this._tools).map((tool) => ({
        key: tool.key,
        title: tool.title,
        ...tool.describe(),
      })),
    );
  }

  async RunAsync([key, id]: [string, string], invocation: Gio.DBusMethodInvocation): Promise<void> {
    try {
      const tool = Object.values(this._tools).find((tool) => tool.key === key);
      const selected = tool?.describe().actions.find((action) => action.id === id);
      if (!selected || selected.disabled) throw new Error('Action unavailable');

      const result = await selected.run();
      if (result === false || result === null) throw new Error('Action unavailable');

      invocation.return_value(null);
    } catch (error) {
      invocation.return_dbus_error(
        'org.gnome.Shell.Extensions.AuroraShell.ActionFailed',
        String(error),
      );
    }
  }
}
