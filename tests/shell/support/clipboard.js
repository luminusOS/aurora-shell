import GdkPixbuf from 'gi://GdkPixbuf';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';

import {
  getAuroraModule,
  getAuroraSettings,
  runScenarios,
  waitForCondition,
  waitForModuleState,
  waitForTiming,
} from './testUtils.js';

const MODULE_KEY = 'module-clipboard-history';
export const CLIPBOARD = Meta.SelectionType.SELECTION_CLIPBOARD;
const TEXT_MIME_TYPE = 'text/plain;charset=utf-8';
const SENSITIVE_MIME_TYPE = 'x-kde-passwordManagerHint';
/** How many copies the history deals with at the same time. */
const PLACES = 32;

export function getClipboardManager() {
  return getAuroraModule('clipboard-history').manager;
}

export function waitForClipboardHistory() {
  const { store } = getClipboardManager();
  return waitForCondition({
    evaluate: () => store.loaded,
    signals: [[store, 'changed']],
    description: 'the clipboard history to load',
  });
}

export async function setClipboardEnabled(enabled) {
  const settings = getAuroraSettings();
  settings.set_boolean(MODULE_KEY, enabled);
  await waitForModuleState(settings, MODULE_KEY, 'clipboard-history', enabled);
  if (enabled) await waitForClipboardHistory();
  // Mutter applies a change of the shortcuts only when it is idle.
  await Scripting.waitLeisure();
}

/** Copies like an application does, and returns what it put on the clipboard. */
export function copyText(text, { sensitive = false } = {}) {
  const owner = Meta.SelectionSourceMemory.new(
    TEXT_MIME_TYPE,
    new globalThis.TextEncoder().encode(text),
  );
  if (sensitive) owner.get_mimetypes = () => [TEXT_MIME_TYPE, SENSITIVE_MIME_TYPE];
  global.display.get_selection().set_owner(CLIPBOARD, owner);
  return owner;
}

export function copyImage(bytes, mimeType = 'image/png') {
  const owner = Meta.SelectionSourceMemory.new(mimeType, bytes);
  global.display.get_selection().set_owner(CLIPBOARD, owner);
  return owner;
}

/** Each color makes a different image. */
export function createImage(color, format = 'png') {
  const pixbuf = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, false, 8, 8, 8);
  pixbuf.fill(color);
  const [, bytes] = pixbuf.save_to_bufferv(format, [], []);
  return bytes;
}

export function readClipboard() {
  return new Promise((resolve) => {
    St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (_clipboard, text) =>
      resolve(text),
    );
  });
}

/** Closes the application that owns the clipboard, so mutter puts back the text it saved. */
export async function closeApplication(owner) {
  // Mutter saves the text in other threads, and nothing tells when it finishes.
  await waitForTiming(100, 'the copy of mutter in progress');
  const text = await readClipboard();
  const selection = global.display.get_selection();
  selection.unset_owner(CLIPBOARD, owner);
  // This text is not marked as sensitive, whatever the application said about it.
  if (selection.get_mimetypes(CLIPBOARD).join() !== TEXT_MIME_TYPE)
    throw new Error('Mutter did not put the text back');
  if ((await readClipboard()) !== text) throw new Error('Mutter put another text back');
}

export function listTexts({ store } = getClipboardManager()) {
  return store.search('').map(({ text }) => text);
}

export function findEntry(text, { store } = getClipboardManager()) {
  return store.search('').find((entry) => entry.text === text);
}

export async function waitForEntry(text) {
  const manager = getClipboardManager();
  return waitForCondition({
    evaluate: () => findEntry(text, manager),
    signals: [[manager.store, 'changed']],
    description: `"${text}" to be saved`,
  });
}

/** Copies a text and returns its entry, which is an old one if it was in the history. */
export function capture(text) {
  copyText(text);
  const { store } = getClipboardManager();
  return waitForCondition({
    evaluate: () => {
      const newest = [...store._entries.values()].at(-1);
      return newest?.text === text && newest;
    },
    signals: [[store, 'changed']],
    description: `"${text}" to be the newest entry`,
  });
}

/** Opens the panel after copying these texts, so that the last one is on top. */
export async function openPanel(...texts) {
  for (const text of texts) await capture(text);
  const manager = getClipboardManager();
  manager.openPanel();
  await Scripting.waitLeisure();
  return manager.panel;
}

export function getCard(text) {
  const card = getClipboardManager().panel._list._items.find((item) => item.entry.text === text);
  if (!card) throw new Error(`"${text}" has no card`);
  return card;
}

/**
 * Checks the texts of the whole history, from the newest to the oldest.
 *
 * What is copied is saved in order, so once a last text is there, nothing else is on its way.
 */
export async function expectHistory(expected, description) {
  const manager = getClipboardManager();
  manager.remove(await capture(`last-${GLib.uuid_string_random()}`));
  const texts = listTexts(manager).join();
  if (texts !== expected.join())
    throw new Error(
      `${description}: the history has "${texts.slice(0, 200)}" instead of "${expected}"`,
    );
}

/** Runs each scenario on an empty history that is not shown. */
export async function runClipboardScenarios(scenarios, around = (scenario) => scenario()) {
  await waitForClipboardHistory();
  await runScenarios(scenarios, (scenario) => {
    const manager = getClipboardManager();
    manager.panel?.destroy();
    for (const entry of manager.store.search('')) manager.remove(entry);
    return around(scenario);
  });
}

/**
 * Leaves copies in every stage: one image being saved, texts that wait for their turn, and a last
 * one that waits for room. Calling `finish` lets the history deal with all of them.
 */
export async function fillQueue() {
  const { store, _monitor: monitor } = getClipboardManager();
  const saving = holdMethod(store._images, 'save');
  copyImage(createImage(0x112233ff));
  await saving.started;

  const texts = Array.from({ length: PLACES - 1 }, (_, index) => `${index + 1}`);
  for (const text of texts) copyText(text);
  // The history asked for these texts first, so it has them by now.
  await readClipboard();
  copyText('replaced');
  copyText('waiting');

  return {
    saved: [...texts.reverse(), 'Image'],
    async finish() {
      saving.release();
      await monitor._saved;
    },
  };
}

/** Makes a method wait: `started` tells when it is called, and `release` lets it go on. */
export function holdMethod(object, name) {
  const method = object[name];
  const started = Promise.withResolvers();
  const released = Promise.withResolvers();
  object[name] = async function (...args) {
    started.resolve(args);
    await released.promise;
    return method.apply(this, args);
  };
  return {
    started: started.promise,
    release() {
      object[name] = method;
      released.resolve();
    },
  };
}
