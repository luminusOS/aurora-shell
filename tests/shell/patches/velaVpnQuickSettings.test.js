import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
  EXTENSION_UUID,
  expect,
  getAuroraSettings,
  runScenarios,
  waitForExtension,
  waitForFrame,
  waitForModuleState,
  waitForTiming,
} from '../support/testUtils.js';

const MODULE_KEY = 'module-vela-vpn-quick-settings';
const FALLBACK_KEY = 'vela-vpn-quick-settings-shell-fallback';
const VELA_NAME = 'org.luminusos.Vela.Agent.Vpn1';
const VELA_INFO = Gio.DBusInterfaceInfo.new_for_xml(`
<node>
  <interface name="${VELA_NAME}">
    <method name="SetConnectionActive">
      <arg type="o" direction="in"/>
      <arg type="b" direction="in"/>
    </method>
  </interface>
</node>`);

const settings = getAuroraSettings();
const connection = { get_path: () => '/org/freedesktop/NetworkManager/Settings/9' };
let toggle = null;
/** What Vela is asked, and what the Shell does by itself. */
let velaCalls = [];
let shellCalls = [];

const turnOn = () => toggle.activateConnection(connection);
const turnOff = () => toggle.deactivateConnection({ connection });
const waitForAnError = () => waitForTiming(200, 'negative check: the Shell does not take over');

async function setEnabled(enabled) {
  settings.set_boolean(MODULE_KEY, enabled);
  await waitForModuleState(settings, MODULE_KEY, 'vela-vpn-quick-settings', enabled);
}

/** Runs `action` with a Vela on the bus, which answers `error` if there is one. */
async function withVela(error, action) {
  const exported = Gio.DBusExportedObject.wrapJSObject(VELA_INFO, {
    SetConnectionActiveAsync([path, isActive], invocation) {
      velaCalls.push(`${path} ${isActive}`);
      if (error) invocation.return_dbus_error(error, 'Refused');
      else invocation.return_value(null);
    },
  });
  exported.export(Gio.DBus.session, `/${VELA_NAME.replaceAll('.', '/')}`);
  let ownerId = 0;
  await new Promise((resolve) => {
    ownerId = Gio.DBus.session.own_name(VELA_NAME, 0, () => resolve(), null);
  });
  try {
    await action();
  } finally {
    Gio.DBus.session.unown_name(ownerId);
    exported.unexport();
  }
}

async function asksVela() {
  await withVela(null, async () => {
    turnOn();
    turnOff();
    await waitForFrame(() => velaCalls.length === 2, 'Vela to be asked');
    const path = connection.get_path();
    expect(velaCalls.join() === `${path} true,${path} false`, `Vela gets ${velaCalls}`);
    await waitForAnError();
    expect(shellCalls.length === 0, `The Shell also does ${shellCalls}`);
  });
}

async function leavesTheShellOutUnlessAsked() {
  turnOn();
  await waitForAnError();
  expect(shellCalls.length === 0, `Without Vela, the Shell does ${shellCalls}`);
}

async function fallsBackToTheShellWithoutVela() {
  settings.set_boolean(FALLBACK_KEY, true);
  turnOn();
  await waitForFrame(() => shellCalls.length === 1, 'the Shell to turn it on');
  turnOff();
  await waitForFrame(() => shellCalls.length === 2, 'the Shell to turn it off');
  expect(shellCalls.join() === 'on,off', `The Shell does ${shellCalls}`);

  await withVela('org.freedesktop.DBus.Error.UnknownMethod', async () => {
    turnOn();
    await waitForFrame(() => shellCalls.length === 3, 'the Shell to replace an older Vela');
  });
}

async function respectsWhatVelaRefuses() {
  settings.set_boolean(FALLBACK_KEY, true);
  await withVela('org.luminusos.Vela.Error.Refused', async () => {
    turnOn();
    await waitForFrame(() => velaCalls.length === 1, 'Vela to be asked');
    await waitForAnError();
    expect(shellCalls.length === 0, `After a refusal, the Shell does ${shellCalls}`);
  });
}

async function returnsTheToggleToTheShell() {
  await setEnabled(false);
  await withVela(null, async () => {
    turnOn();
    turnOff();
    expect(shellCalls.join() === 'on,off', `Without the module, the Shell does ${shellCalls}`);
    await waitForAnError();
    expect(velaCalls.length === 0, `Without the module, Vela gets ${velaCalls}`);
  });
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  toggle = await waitForFrame(
    () => Main.panel.statusArea.quickSettings._network?._vpnToggle,
    'the VPN toggle of the Shell',
  );
  const { _client: client } = toggle;
  const turnOffByShell = () => shellCalls.push('off');
  toggle._client = {
    activate_connection_async: () => shellCalls.push('on'),
    deactivate_connection: turnOffByShell,
    // Since GNOME Shell 51.2.
    deactivate_connection_async: turnOffByShell,
  };

  try {
    await runScenarios(
      [
        asksVela,
        leavesTheShellOutUnlessAsked,
        fallsBackToTheShellWithoutVela,
        respectsWhatVelaRefuses,
        returnsTheToggleToTheShell,
      ],
      async (scenario) => {
        settings.reset(FALLBACK_KEY);
        await setEnabled(true);
        velaCalls = [];
        shellCalls = [];
        try {
          await scenario();
        } finally {
          await setEnabled(false);
        }
      },
    );
  } finally {
    toggle._client = client;
  }
}
