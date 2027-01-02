import type Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import AuroraShellPreferences from './preferences/preferencesWindow.ts';
import { createDeveloperPage } from './dev/preferencesPage.ts';
import { DEVTOOL_INTERFACE, DEVTOOL_PATH } from './dev/protocol.ts';

export default class DevelopmentPreferences extends AuroraShellPreferences {
  private _developerPage: Adw.PreferencesPage | null = null;

  protected override createBottomPage(window: Adw.PreferencesWindow): Adw.PreferencesPage {
    this._developerPage = createDeveloperPage(window);
    return this._developerPage;
  }

  override async fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
    await super.fillPreferencesWindow(window);
    const page = this._developerPage!;
    const cancellable = new Gio.Cancellable();
    async function selectRequestedPage() {
      try {
        const reply = await Gio.DBus.session.call(
          'org.gnome.Shell',
          DEVTOOL_PATH,
          DEVTOOL_INTERFACE,
          'TakeLaunchRequest',
          null,
          null,
          Gio.DBusCallFlags.NO_AUTO_START,
          2000,
          cancellable,
        );
        if (!cancellable.is_cancelled() && reply.get_child_value(0).get_boolean()) {
          window.visible_page = page;
          if (window.visible) window.present();
        }
      } catch {
        // A development package can open preferences without an active DevTool service.
      }
    }
    const subscription = Gio.DBus.session.signal_subscribe(
      'org.gnome.Shell',
      DEVTOOL_INTERFACE,
      'LaunchRequested',
      DEVTOOL_PATH,
      null,
      Gio.DBusSignalFlags.NONE,
      () => void selectRequestedPage(),
    );
    window.connect('close-request', () => {
      cancellable.cancel();
      Gio.DBus.session.signal_unsubscribe(subscription);
      return false;
    });
    await selectRequestedPage();
  }
}
