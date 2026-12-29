import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as FileUtils from 'resource:///org/gnome/shell/misc/fileUtils.js';

import {
  createImage,
  getClipboardManager,
  holdMethod,
  listTexts,
  runClipboardScenarios,
} from '../support/clipboard.js';
import {
  changeSettings,
  EXTENSION_UUID,
  waitForCondition,
  waitForExtension,
  waitForFrame,
  waitForTiming,
} from '../support/testUtils.js';

let folder = null;

/** Opens what the previous history left on the disk. */
async function openStore() {
  const { constructor: ClipboardStore } = getClipboardManager().store;
  const store = new ClipboardStore(folder.get_path());
  await store.load();
  return store;
}

/** Closes the history and checks the texts that come back when it is opened again. */
async function expectSaved(store, expected, description) {
  store.destroy();
  const next = await openStore();
  const texts = listTexts({ store: next }).join();
  if (texts !== expected.join())
    throw new Error(`${description}: "${texts}" came back instead of "${expected}"`);
  return next;
}

function readLog() {
  const [, contents] = folder.get_child('clipboard-history.log').load_contents(null);
  return new globalThis.TextDecoder().decode(contents);
}

function damageLog() {
  const output = folder.get_child('clipboard-history.log').append_to(0, null);
  output.write('{"op":"add","id":"2","kind":"te', null);
  output.close(null);
}

/** Runs something on a full disk, which has room for a new log only after the current one goes. */
async function onFullDisk(callback) {
  const log = folder.get_child('clipboard-history.log');
  const before = readLog();
  const failOnFullDisk = (finish) =>
    function (result) {
      const value = finish.call(this, result);
      if (log.query_exists(null) && readLog() === before)
        throw new Error('No space left on device');
      return value;
    };

  const { append_to_finish: finishAppend } = Gio.File.prototype;
  const { splice_finish: finishSplice } = Gio.OutputStream.prototype;
  Gio.File.prototype.append_to_finish = failOnFullDisk(finishAppend);
  Gio.OutputStream.prototype.splice_finish = failOnFullDisk(finishSplice);
  try {
    await callback();
  } finally {
    Gio.File.prototype.append_to_finish = finishAppend;
    Gio.OutputStream.prototype.splice_finish = finishSplice;
  }
}

function listImageFiles() {
  const children = folder
    .get_child('clipboard-media')
    .enumerate_children('standard::name', 0, null);
  return [...children].map((file) => file.get_name()).sort();
}

async function historyComesBack() {
  let store = await openStore();
  for (const text of ['deleted', 'pinned', 'moved', 'unpinned', 'last']) store.addText(text);
  const [, unpinned, , pinned, deleted] = store.search('');
  store.togglePin(unpinned);
  store.togglePin(pinned);
  store.togglePin(unpinned);
  store.addText('moved');
  store.remove(deleted);
  store = await expectSaved(store, ['pinned', 'moved', 'unpinned', 'last'], 'Reopening');

  store.addText('new');
  store = await expectSaved(store, ['pinned', 'new', 'moved', 'unpinned', 'last'], 'A new text');
  store.destroy();
}

async function onlyTheUserCanReadIt() {
  const mode = 'unix::mode';
  const expectPrivate = (file, permissions) => {
    const found = file.query_info(mode, 0, null).get_attribute_uint32(mode) & 0o777;
    if (found !== permissions) throw new Error(`${file.get_path()} has mode ${found.toString(8)}`);
  };
  folder.delete(null);
  const [log, images] = ['clipboard-history.log', 'clipboard-media'].map((name) =>
    folder.get_child(name),
  );
  let store = await openStore();
  store.addText('text');
  store = await expectSaved(store, ['text'], 'Creating the log');
  expectPrivate(folder, 0o700);
  expectPrivate(log, 0o600);

  log.delete(null);
  store.clear();
  const image = new GLib.Bytes(createImage(0x111111ff));
  await store.addImage('image/png', image, new Gio.Cancellable());
  store = await expectSaved(store, ['Image'], 'Replacing the log');
  expectPrivate(log, 0o600);
  expectPrivate(images, 0o700);
  for (const name of listImageFiles()) expectPrivate(images.get_child(name), 0o600);
  store.destroy();
}

async function clearedTextsLeaveTheDisk() {
  let store = await openStore();
  store.addText('pinned');
  store.togglePin(store.search('')[0]);
  store.addText('cleared');
  store.clear();
  store = await expectSaved(store, ['pinned'], 'Clearing the history');
  if (readLog().includes('cleared')) throw new Error('A cleared text is still on the disk');

  store.remove(store.search('')[0]);
  store.clear();
  store = await expectSaved(store, [], 'Clearing everything');
  if (readLog().includes('pinned')) throw new Error('The last text is still on the disk');
  store.addText('new');
  store = await expectSaved(store, ['new'], 'A text after clearing everything');
  store.destroy();
}

async function changesDuringWritesAreSavedOnce() {
  let store = await openStore();
  const appending = holdMethod(Gio.File.prototype, 'append_to_async');
  store.addText('first');
  await appending.started;
  store.addText('second');
  store.clear();
  store.addText('third');

  const replacing = holdMethod(Gio.File.prototype, 'replace_async');
  appending.release();
  await replacing.started;
  store.addText('fourth');
  replacing.release();
  store = await expectSaved(store, ['fourth', 'third'], 'Changes during the writes');
  const { length } = readLog().trim().split('\n');
  if (length !== 2) throw new Error(`There are ${length} operations on the disk instead of 2`);
  store.destroy();
}

async function failedWritesAreTriedAgain() {
  let store = await openStore();
  store.addText('cleared');
  store = await expectSaved(store, ['cleared'], 'Reopening');

  const { _log: log } = store;
  const { _file: file, _retry: retry } = log;
  const { schedule } = retry;
  const delays = [];
  retry.schedule = (delay, callback) => {
    delays.push(delay);
    schedule.call(retry, delay / 20, callback);
  };
  let warnings = 0;
  store.connect('save-failed', () => warnings++);
  log._file = Gio.File.new_for_path('/dev/null/no-folder/log');
  store.clear();
  await waitForCondition({
    evaluate: () => warnings > 0,
    signals: [[store, 'save-failed']],
    description: 'the warning about writes that keep failing',
  });
  if (delays.join() !== '1000,2000,4000') throw new Error(`It waited ${delays} ms`);

  for (const text of ['first', 'second', 'third']) store.addText(text);
  await waitForTiming(50, 'in progress: the wait for the next try');
  if (delays.length !== 3) throw new Error('A new text did not wait for the next try');
  await waitForTiming(400, 'in progress: more tries that fail');
  if (delays.length < 4) throw new Error('It gave up');
  if (warnings !== 1) throw new Error(`It warned ${warnings} times`);

  log._file = file;
  await waitForCondition({
    evaluate: () => !retry.active,
    signals: [[file.monitor_file(0, null), 'changed']],
    description: 'the next try',
  });
  store = await expectSaved(store, ['third', 'second', 'first'], 'Failed writes');
  if (readLog().includes('cleared')) throw new Error('A cleared text is still on the disk');
  store.destroy();
}

async function fullDiskKeepsTheOldLog() {
  let store = await openStore();
  store.addText('saved');
  store = await expectSaved(store, ['saved'], 'Reopening');
  store.destroy();
  damageLog();
  const before = readLog();

  await onFullDisk(async () => {
    store = await openStore();
    await waitForFrame(() => store._log._retry.active, 'the write that fails');
  });
  if (readLog() !== before) throw new Error('A write that failed replaced the log');
  store.destroy();
}

async function removedTextsLeaveAFullDisk() {
  let store = await openStore();
  store.addText('pinned');
  store.togglePin(store.search('')[0]);
  for (const text of ['cleared', 'removed']) store.addText(text);
  store = await expectSaved(store, ['pinned', 'removed', 'cleared'], 'Reopening');

  await onFullDisk(async () => {
    const { _retry: retry } = store._log;
    store.remove(store.search('')[1]);
    await waitForFrame(() => retry.active, 'the write that fails');
    await waitForFrame(() => !retry.active, 'the next try');
    store = await expectSaved(store, ['pinned', 'cleared'], 'Removing a text on a full disk');
  });
  await onFullDisk(async () => {
    store.clear();
    store = await expectSaved(store, ['pinned'], 'Clearing the history on a full disk');
  });
  store.destroy();
}

async function damagedLogLosesOnlyWhatIsDamaged() {
  let store = await openStore();
  store.addText('first');
  store = await expectSaved(store, ['first'], 'Reopening');
  damageLog();

  store = await expectSaved(store, ['first'], 'An interrupted write');
  store.addText('second');
  store = await expectSaved(store, ['second', 'first'], 'A text after an interrupted write');
  store.destroy();
}

async function longLogIsWrittenAgain() {
  let store = await openStore();
  store.addText('text');
  // Neither of the two sessions makes enough changes by itself.
  for (let session = 0; session < 2; session++) {
    const [entry] = store.search('');
    for (let change = 0; change < 301; change++) store.togglePin(entry);
    store = await expectSaved(store, ['text'], 'Many changes');
  }
  const { length } = readLog().trim().split('\n');
  if (length > 510) throw new Error(`There are ${length} operations on the disk`);
  store.togglePin(store.search('')[0]);
  store = await expectSaved(store, ['text'], 'One more change');
  if (!store.search('')[0].pinned) throw new Error('The last change is missing');
  store.destroy();
}

async function imagesAndTheirFilesStayTogether() {
  let store = await openStore();
  for (const color of [0x111111ff, 0x222222ff, 0x333333ff])
    await store.addImage('image/png', new GLib.Bytes(createImage(color)), new Gio.Cancellable());
  const [lost, cut, kept] = store.search('');
  Gio.File.new_for_path(lost.filePath).delete(null);
  Gio.File.new_for_path(cut.filePath).replace_contents('cut', null, false, 0, null);
  const name = GLib.path_get_basename(kept.filePath);
  const thumbnail = name.replace('.png', '.thumb.png');

  const uuid = GLib.uuid_string_random();
  for (const orphan of [`7.${uuid}.png`, `7.${uuid}.thumb.png`, `1.png.${uuid}.tmp`, 'other.tmp'])
    folder.get_child('clipboard-media').get_child(orphan).create(0, null).close(null);

  store = await expectSaved(store, ['Image'], 'A lost image and an incomplete one');
  if (store.search('')[0].filePath !== kept.filePath) throw new Error('The wrong image came back');
  const files = listImageFiles().join();
  if (files !== [name, thumbnail, 'other.tmp'].sort().join())
    throw new Error(`The folder with the images has ${files}`);
  store = await expectSaved(store, ['Image'], 'Reopening after that');
  if (readLog().includes(lost.filePath)) throw new Error('The lost image is still in the log');
  store.destroy();
}

async function nothingIsTriedWithoutTheModule() {
  const { _log: log } = getClipboardManager().store;
  const { _retry: retry } = log;
  log._file = Gio.File.new_for_path('/dev/null/no-folder/log');
  log.rewrite();
  await waitForFrame(() => retry.active, 'the write that fails');

  changeSettings({ 'module-clipboard-history': false });
  const { active } = retry;
  changeSettings({ 'module-clipboard-history': true });
  if (active) throw new Error('The next try stays after the module');
}

async function inNewFolder(scenario) {
  folder = Gio.File.new_for_path(GLib.Dir.make_tmp('aurora-clipboard-XXXXXX'));
  try {
    await scenario();
  } finally {
    FileUtils.recursivelyDeleteDir(folder, true);
  }
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  await runClipboardScenarios(
    [
      historyComesBack,
      onlyTheUserCanReadIt,
      clearedTextsLeaveTheDisk,
      changesDuringWritesAreSavedOnce,
      failedWritesAreTriedAgain,
      fullDiskKeepsTheOldLog,
      removedTextsLeaveAFullDisk,
      damagedLogLosesOnlyWhatIsDamaged,
      longLogIsWrittenAgain,
      imagesAndTheirFilesStayTogether,
      nothingIsTriedWithoutTheModule,
    ],
    inNewFolder,
  );
}
