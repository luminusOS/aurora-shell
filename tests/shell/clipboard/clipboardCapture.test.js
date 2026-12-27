import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
  CLIPBOARD,
  capture,
  closeApplication,
  copyImage,
  copyText,
  createImage,
  expectHistory,
  fillQueue,
  findEntry,
  getClipboardManager,
  holdMethod,
  readClipboard,
  runClipboardScenarios,
  setClipboardEnabled,
  waitForClipboardHistory,
  waitForEntry,
} from '../support/clipboard.js';
import { EXTENSION_UUID, getAuroraSettings, waitForExtension } from '../support/testUtils.js';

const PERSIST_KEY = 'clipboard-history-persist';

function expectFiles(expected, description) {
  const directory = getClipboardManager().store._images._directory;
  const files = [...Gio.File.new_for_path(directory).enumerate_children('standard::name', 0, null)];
  if (files.length !== expected)
    throw new Error(`${description} left ${files.map((file) => file.get_name())} on the disk`);
}

function hasImageOnClipboard() {
  return global.display.get_selection().get_mimetypes(CLIPBOARD).join() === 'image/png';
}

async function copiesAreSavedInOrder() {
  const { finish, saved } = await fillQueue();
  await finish();
  await waitForEntry('waiting');
  await expectHistory(['waiting', ...saved], 'More copies than places');
}

async function largeCopiesTakeMoreRoom() {
  const selection = global.display.get_selection();
  const transfers = [];
  selection.transfer_async = (...args) => transfers.push(args);
  for (const color of [0x100000ff, 0x200000ff, 0x300000ff, 0x400000ff, 0x500000ff])
    copyImage(createImage(color));
  delete selection.transfer_async;
  if (transfers.length !== 4) throw new Error(`Aurora is reading ${transfers.length} images`);
  // By now the clipboard has only the last image.
  for (const args of transfers) selection.transfer_async(...args);
  await expectHistory(['Image'], 'More images than places');
}

async function blankAndTooLargeTextsAreLeftOut() {
  copyText(' \n');
  const text = 'a'.repeat(1024 * 1024);
  getClipboardManager().remove(await capture(text));
  copyText(`b${text}`);
  await expectHistory([], 'A blank text and one above the limit');
}

async function silentApplicationDoesNotStopTheHistory() {
  const selection = global.display.get_selection();
  selection.transfer_async = (_type, _mimeType, _size, _output, cancellable, callback) => {
    cancellable.connect(() => callback(selection, null));
  };
  const { _deadline: deadline } = getClipboardManager()._monitor;
  const { schedule } = deadline;
  deadline.schedule = (_delay, callback) => schedule.call(deadline, 100, callback);
  copyText('silent');
  delete selection.transfer_async;
  await expectHistory([], 'An application that does not answer');
  delete deadline.schedule;
}

async function imageIsPreferredToText() {
  const selection = global.display.get_selection();
  selection.get_mimetypes = () => ['text/plain', 'image/png'];
  copyImage(createImage(0x222222ff));
  delete selection.get_mimetypes;
  await expectHistory(['Image'], 'Something that is a text and an image');
}

async function imageMustBeWhatItsApplicationSays() {
  copyImage(new globalThis.TextEncoder().encode('no image'));
  copyImage(createImage(0x333333ff), 'image/jpeg');
  await expectHistory([], 'A text and a PNG that were offered as other images');
  expectFiles(0, 'A text and a PNG that were offered as other images');

  copyImage(createImage(0x333333ff, 'jpeg'), 'image/jpg');
  await expectHistory(['Image'], 'A JPEG with its unofficial name');
}

async function failedImageCanBeCopiedAgain() {
  const { _images: images } = getClipboardManager().store;
  const { _directory: directory } = images;
  const png = createImage(0x333333ff);
  images._directory = '/dev/null/no-folder';
  copyImage(png);
  await expectHistory([], 'An image that cannot be saved');
  images._directory = directory;
  copyImage(png);
  await expectHistory(['Image'], 'The same image again');
}

async function imageIsKeptWithoutThumbnail() {
  const { prototype } = GdkPixbuf.Pixbuf;
  const { save_to_streamv_async: save } = prototype;
  prototype.save_to_streamv_async = () => {
    throw new Error('Simulated failure');
  };
  try {
    copyImage(createImage(0x444444ff));
    await expectHistory(['Image'], 'An image without a thumbnail');
  } finally {
    prototype.save_to_streamv_async = save;
  }
  expectFiles(1, 'An image without a thumbnail');
  if (!GLib.file_test(findEntry('Image').filePath, GLib.FileTest.EXISTS))
    throw new Error('The image is not on the disk');
}

async function removedCopyCanBeCopiedAgain() {
  const manager = getClipboardManager();
  manager.remove(await capture('text'));
  await capture('text');
  manager.clear();
  await capture('text');
  await expectHistory(['text'], 'A text that was removed and cleared');
}

async function clearingDropsPendingCopies() {
  const { finish } = await fillQueue();
  getClipboardManager().clear();
  await finish();
  await expectHistory([], 'Copies from before the history was cleared');
  expectFiles(0, 'Clearing the history');
}

async function clearingKeepsPinnedEntriesAndClipboard() {
  const manager = getClipboardManager();
  manager.togglePin(await capture('pinned'));
  await capture('text');
  await expectHistory(['pinned', 'text'], 'Copying a text after pinning another');

  copyText('text');
  manager.clear();
  const text = await readClipboard();
  if (text !== 'text') throw new Error(`Clearing the history left "${text}" on the clipboard`);
  await expectHistory(['pinned'], 'Clearing the history');
}

async function restoredEntryKeepsItsPlace() {
  await capture('older');
  copyImage(createImage(0x666666ff));
  await capture('newer');
  await getClipboardManager()._monitor.restore(findEntry('Image'));
  if (!hasImageOnClipboard()) throw new Error('The image is not on the clipboard');
  await expectHistory(['newer', 'Image', 'older'], 'Restoring an image');

  copyText('older');
  await expectHistory(['older', 'newer', 'Image'], 'Copying a text again after that');
}

async function restoredEntryReplacesTheCopyThatWaits() {
  await capture('older');
  const { finish, saved } = await fillQueue();
  await getClipboardManager()._monitor.restore(findEntry('older'));
  await finish();
  await expectHistory([...saved, 'older'], 'Restoring a text when there was no room');
}

/** Does something while an image is loaded to be put back, and returns whether it still was. */
async function interruptRestoredImage(action) {
  const loading = holdMethod(Gio.File.prototype, 'load_bytes_async');
  const restoring = getClipboardManager()._monitor.restore(findEntry('Image'));
  await loading.started;
  await action();
  loading.release();
  await restoring;
  return hasImageOnClipboard();
}

async function onlyNewerActionsReplaceRestoredImage() {
  copyImage(createImage(0x777777ff));
  await capture('older');

  const owner = copyText('text');
  if (!(await interruptRestoredImage(() => closeApplication(owner))))
    throw new Error('An application that closed kept the image from the clipboard');

  copyText('text');
  const older = findEntry('older');
  if (await interruptRestoredImage(() => getClipboardManager()._monitor.restore(older)))
    throw new Error('The image replaced an entry that was chosen after it');
  if (await interruptRestoredImage(() => copyText('newer')))
    throw new Error('The image replaced a new copy');
  if (await interruptRestoredImage(() => setClipboardEnabled(false)))
    throw new Error('The image was put on the clipboard after the module was disabled');
  await setClipboardEnabled(true);
}

async function incognitoDropsPendingAndNewCopies() {
  const manager = getClipboardManager();
  const { finish } = await fillQueue();
  manager.setIncognito(true);
  await finish();
  copyText('private');
  const text = await readClipboard();
  if (text !== 'private') throw new Error(`Incognito left "${text}" on the clipboard`);
  manager.setIncognito(false);
  await expectHistory([], 'Incognito');
  expectFiles(0, 'Incognito');
}

async function disablingDropsPendingCopies() {
  const { finish } = await fillQueue();
  await setClipboardEnabled(false);
  await finish();
  await setClipboardEnabled(true);
  await expectHistory([], 'Copies from before the module was disabled');
  expectFiles(0, 'Disabling the module');
}

async function incognitoOutlivesOnlyTheChangeOfHistory() {
  const settings = getAuroraSettings();
  getClipboardManager().setIncognito(true);
  copyText('private');
  settings.set_boolean(PERSIST_KEY, !settings.get_boolean(PERSIST_KEY));
  if (!getClipboardManager().incognito) throw new Error('Changing the history ended incognito');
  copyText('private too');
  getClipboardManager().setIncognito(false);
  await waitForClipboardHistory();
  await expectHistory([], 'Incognito in both histories');

  getClipboardManager().setIncognito(true);
  copyText('private again');
  await setClipboardEnabled(false);
  await setClipboardEnabled(true);
  if (getClipboardManager().incognito) throw new Error('Incognito outlived the module');
  await expectHistory([], 'Incognito before the module was enabled again');
  settings.reset(PERSIST_KEY);
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  await runClipboardScenarios([
    copiesAreSavedInOrder,
    largeCopiesTakeMoreRoom,
    blankAndTooLargeTextsAreLeftOut,
    silentApplicationDoesNotStopTheHistory,
    imageIsPreferredToText,
    imageMustBeWhatItsApplicationSays,
    failedImageCanBeCopiedAgain,
    imageIsKeptWithoutThumbnail,
    removedCopyCanBeCopiedAgain,
    clearingDropsPendingCopies,
    clearingKeepsPinnedEntriesAndClipboard,
    restoredEntryKeepsItsPlace,
    restoredEntryReplacesTheCopyThatWaits,
    onlyNewerActionsReplaceRestoredImage,
    incognitoDropsPendingAndNewCopies,
    disablingDropsPendingCopies,
    incognitoOutlivesOnlyTheChangeOfHistory,
  ]);
}
