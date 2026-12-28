import Gio from 'gi://Gio';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';

import {
  capture,
  getClipboardManager,
  runClipboardScenarios,
  setClipboardEnabled,
} from '../support/clipboard.js';
import {
  expect,
  EXTENSION_UUID,
  getAuroraSettings,
  waitForExtension,
} from '../support/testUtils.js';

const LINK_PREVIEWS_KEY = 'clipboard-history-link-previews';

let lookups = [];

function listLookups() {
  return lookups
    .map(({ host, cancellable }) => (cancellable.is_cancelled() ? `${host}: cancelled` : host))
    .join();
}

function expectLookups(expected, action) {
  expect(listLookups() === expected.join(), `${action}: the lookups are ${listLookups()}`);
}

async function onlyTheRemovedLinkIsCancelled() {
  const removed = await capture('https://removed.example/');
  await capture('https://kept.example/');
  await capture('https://third.example/');
  expectLookups(['removed.example.', 'kept.example.'], 'Copying three links');

  getClipboardManager().remove(removed);
  expectLookups(['removed.example.: cancelled', 'kept.example.'], 'Removing a link');

  await capture('https://removed.example/');
  expectLookups(
    ['removed.example.: cancelled', 'kept.example.', 'removed.example.'],
    'Copying the removed link again',
  );

  getClipboardManager().clear();
  expectLookups(
    ['removed.example.', 'kept.example.', 'removed.example.'].map((host) => `${host}: cancelled`),
    'Clearing the history',
  );
}

async function cancelledRequestLeavesTheNextOneAlone() {
  const manager = getClipboardManager();
  await capture('https://link.example/');
  manager.setIncognito(true);
  manager.setIncognito(false);
  await capture('text');
  await capture('https://link.example/');
  expectLookups(['link.example.: cancelled', 'link.example.'], 'Copying a link again');

  const [cancelled] = lookups;
  cancelled.answer();
  await Scripting.waitLeisure();
  manager.clear();
  expectLookups(['link.example.: cancelled', 'link.example.: cancelled'], 'Clearing the history');
}

async function nothingIsRequestedOnceItIsNotAllowed() {
  const settings = getAuroraSettings();
  const toggles = {
    Incognito: async (allowed) => getClipboardManager().setIncognito(!allowed),
    'Turning the previews off': async (allowed) => settings.set_boolean(LINK_PREVIEWS_KEY, allowed),
    'Disabling the module': setClipboardEnabled,
  };

  for (const [action, setAllowed] of Object.entries(toggles)) {
    lookups = [];
    await capture('https://link.example/');
    await setAllowed(false);
    await setAllowed(true);
    expectLookups(['link.example.: cancelled'], action);
    getClipboardManager().clear();
  }

  settings.set_boolean(LINK_PREVIEWS_KEY, false);
  lookups = [];
  await capture('https://link.example/');
  expectLookups([], 'Copying a link without previews');
}

/** Looking up a host is the first thing that a request does. */
async function withoutAnswers(scenario) {
  const resolver = Gio.Resolver.get_default();
  lookups = [];
  resolver.lookup_by_name_with_flags_async = (host, _flags, cancellable, callback) =>
    lookups.push({ host, cancellable, answer: () => callback(resolver, null) });
  resolver.lookup_by_name_with_flags_finish = () => [];
  getAuroraSettings().set_boolean(LINK_PREVIEWS_KEY, true);
  try {
    await scenario();
  } finally {
    delete resolver.lookup_by_name_with_flags_async;
    delete resolver.lookup_by_name_with_flags_finish;
  }
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  await runClipboardScenarios(
    [
      onlyTheRemovedLinkIsCancelled,
      cancelledRequestLeavesTheNextOneAlone,
      nothingIsRequestedOnceItIsNotAllowed,
    ],
    withoutAnswers,
  );
}
