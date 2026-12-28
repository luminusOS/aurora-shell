import {
  capture,
  closeApplication,
  copyText,
  expectHistory,
  fillQueue,
  getClipboardManager,
  runClipboardScenarios,
  waitForEntry,
} from '../support/clipboard.js';
import { EXTENSION_UUID, waitForExtension } from '../support/testUtils.js';

async function sensitiveCopiesAreNotRead() {
  const selection = global.display.get_selection();
  let reads = 0;
  selection.transfer_async = () => {
    reads++;
  };
  copyText('password', { sensitive: true });
  delete selection.transfer_async;
  if (reads > 0) throw new Error('Aurora read a password');

  const { finish, saved } = await fillQueue();
  copyText('password', { sensitive: true });
  await finish();
  await expectHistory(saved, 'A password copied when there was no room');
}

async function copyThatWaitsOutlivesItsApplication() {
  const { finish, saved } = await fillQueue();
  await closeApplication(copyText('last'));
  await finish();
  await waitForEntry('last');
  await expectHistory(['last', ...saved], 'An application that closed too early');
}

async function nothingReturnsWhenApplicationsClose() {
  const manager = getClipboardManager();
  await capture('kept');

  await closeApplication(copyText('password', { sensitive: true }));
  await expectHistory(['kept'], 'Closing a password manager');

  let owner = copyText('removed');
  manager.remove(await waitForEntry('removed'));
  await closeApplication(owner);
  await expectHistory(['kept'], 'Closing the application of a removed text');

  manager.setIncognito(true);
  owner = copyText('private');
  manager.setIncognito(false);
  await closeApplication(owner);
  await expectHistory(['kept'], 'Closing the application of a private text');

  await capture('newer');
  owner = copyText('cleared');
  await waitForEntry('cleared');
  manager.clear();
  await closeApplication(owner);
  await expectHistory([], 'Closing the application of a cleared text');
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  await runClipboardScenarios([
    sensitiveCopiesAreNotRead,
    copyThatWaitsOutlivesItsApplication,
    nothingReturnsWhenApplicationsClose,
  ]);
}
