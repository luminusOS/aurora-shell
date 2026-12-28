import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { ClipboardHistory } from '~/clipboard/clipboardHistory.ts';
import type { ClipboardManager } from '~/clipboard/clipboardManager.ts';
import type { ClipboardStore } from '~/clipboard/clipboardStore.ts';
import type { Module } from '~/module.ts';
import { action, type RuntimeAction } from './protocol.ts';

const MESSAGES = [
  'Aurora dev note: clipboard entry',
  'Release checklist item',
  'GNOME Shell test payload',
  'Temporary clipboard sample',
  'Debug message from DevTool',
] as const;

const SAMPLE_LINK = 'https://github.com/boerdereinar/copyous';

const SAMPLE_CODE = `function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;

  return value;
}`;

const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==';

export class ClipboardHistoryDevTool {
  readonly key = 'clipboard-history';
  readonly title = 'Clipboard';

  constructor(private readonly _getModule: (key: string) => Module | null) {}

  get manager(): ClipboardManager | null {
    const module = this._getModule('clipboard-history');
    return module instanceof ClipboardHistory ? module.manager : null;
  }

  describe(): { details: string[]; actions: RuntimeAction[] } {
    const { manager } = this;
    if (!manager) return { details: ['Clipboard History disabled'], actions: [] };

    const { store } = manager;
    const count = store.search('').length;
    return {
      details: [`${count} history entries`],
      actions: [
        action('openPanel', 'Open Panel', () => manager.openPanel()),
        action('addRandomMessage', 'Add Message', () => addMessages(store, 1)),
        action('addRandomMessages', 'Add 5 Messages', () => addMessages(store, 5)),
        action('clearHistory', 'Clear History', () => manager.clear(), count === 0),
        action('addSampleImage', 'Add Image', () => addImage(store)),
        action('addSampleLink', 'Add Link', () => store.addText(SAMPLE_LINK)),
        action('addSampleCode', 'Add Code', () => store.addText(SAMPLE_CODE)),
      ],
    };
  }
}

function addMessages(store: ClipboardStore, count: number): void {
  for (let i = 0; i < count; i++)
    store.addText(`${MESSAGES[i % MESSAGES.length]} #${GLib.uuid_string_random()}`);
}

function addImage(store: ClipboardStore): Promise<void> {
  const bytes = new GLib.Bytes(GLib.base64_decode(SAMPLE_PNG_BASE64));
  return store.addImage('image/png', bytes, new Gio.Cancellable());
}
