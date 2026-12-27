import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
  changeSettings,
  expect,
  EXTENSION_UUID,
  waitForExtension,
  waitForFrame,
} from '../support/testUtils.js';

export async function run() {
  const { layoutManager, overview, sessionMode } = Main;
  await waitForExtension(EXTENSION_UUID);
  changeSettings({ 'module-no-overview': false });
  await waitForFrame(() => !layoutManager._startingUp, 'the startup animation');

  // The Shell loads the extension after its startup, so the test has to go back to it. Emitting the
  // signal of its end would also run this test again.
  const { connect } = layoutManager;
  let completeStartup = null;
  layoutManager._startingUp = true;
  layoutManager.connect = (signal, callback) => {
    if (signal === 'startup-complete') completeStartup = callback;
    return connect.call(layoutManager, signal, callback);
  };
  try {
    changeSettings({ 'module-no-overview': true });
    expect(!sessionMode.hasOverview, 'The startup animation would show the overview');
    changeSettings({ 'module-no-overview': false });
    expect(sessionMode.hasOverview, 'The session loses its overview with the module');
    changeSettings({ 'module-no-overview': true });
  } finally {
    layoutManager._startingUp = false;
    delete layoutManager.connect;
  }

  overview.show();
  await waitForFrame(() => overview.visible && !overview.animationInProgress, 'the overview');
  completeStartup();
  expect(sessionMode.hasOverview, 'The session has no overview after the startup');
  await waitForFrame(() => !overview.visible, 'the overview of the startup to close');
  overview.show();
  await waitForFrame(() => overview.visible && !overview.animationInProgress, 'the overview again');

  changeSettings({ 'module-no-overview': false });
  changeSettings({ 'module-no-overview': true });
  expect(sessionMode.hasOverview, 'A session that is running loses its overview');
}
