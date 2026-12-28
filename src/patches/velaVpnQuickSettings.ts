import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { getRemoteError } from '~/core/ioErrors.ts';
import { logger } from '~/core/logger.ts';
import { overrideMethod } from '~/core/overrideMethod.ts';
import { Module } from '~/module.ts';
import { attachToQuickSettings } from '~/shared/quickSettings.ts';

const VELA_NAME = 'org.luminusos.Vela.Agent.Vpn1';
const VELA_PATH = '/org/luminusos/Vela/Agent/Vpn1';
const SHELL_FALLBACK_KEY = 'vela-vpn-quick-settings-shell-fallback';

/** Any other error comes from Vela itself, and the Shell must not try again behind its back. */
const VELA_MISSING_ERRORS = [
  'org.freedesktop.DBus.Error.ServiceUnknown',
  'org.freedesktop.DBus.Error.NameHasNoOwner',
  'org.freedesktop.DBus.Error.UnknownMethod',
  'org.freedesktop.DBus.Error.UnknownObject',
  'org.freedesktop.DBus.Error.UnknownInterface',
];

/** Makes the VPN toggle of the Shell ask Vela to change a connection. */
export class VelaVpnQuickSettings extends Module {
  override enable(): void {
    attachToQuickSettings(this.scope, 'NMVpnToggle', (toggle) => {
      overrideMethod(this.scope, toggle, 'activateConnection', (activate) => (connection) => {
        void this._setActive(connection, true, () => activate.call(toggle, connection));
      });
      overrideMethod(this.scope, toggle, 'deactivateConnection', (deactivate) => (active) => {
        void this._setActive(active.connection, false, () => deactivate.call(toggle, active));
      });
    });
  }

  override disable(): void {
    this.scope.dispose();
  }

  private async _setActive(
    connection: { get_path(): string },
    isActive: boolean,
    askShell: () => void,
  ): Promise<void> {
    try {
      await Gio.DBus.session.call(
        VELA_NAME,
        VELA_PATH,
        VELA_NAME,
        'SetConnectionActive',
        new GLib.Variant('(ob)', [connection.get_path(), isActive]),
        null,
        Gio.DBusCallFlags.NONE,
        -1,
        null,
      );
    } catch (e) {
      logger.warn(`Vela did not change the VPN: ${e}`, { prefix: 'VelaVpnQuickSettings' });
      const isMissing = VELA_MISSING_ERRORS.includes(getRemoteError(e));
      if (isMissing && this.context.settings.getBoolean(SHELL_FALLBACK_KEY)) askShell();
    }
  }
}
