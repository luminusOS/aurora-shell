import {
  changeSettings,
  ensureOverviewHidden,
  expect,
  EXTENSION_UUID,
  waitForExtension,
  waitForFrame,
  waitForTiming,
} from '../support/testUtils.js';
import { closeWindows, openWindow } from '../support/windows.js';

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  await ensureOverviewHidden();
  try {
    const window = await openWindow();
    const other = await openWindow();
    await waitForFrame(() => other.has_focus(), 'the last window');
    changeSettings({ 'module-focus-launched-windows': true });
    global.display.emit('window-demands-attention', window);
    await waitForFrame(() => window.has_focus(), 'the window that asks for attention');

    changeSettings({ 'module-focus-launched-windows': false });
    global.display.emit('window-demands-attention', other);
    await waitForTiming(300, 'negative check: many frames');
    expect(window.has_focus(), 'It raises windows without the module');
  } finally {
    await closeWindows();
  }
}
