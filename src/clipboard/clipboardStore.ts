import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { EventEmitter } from 'resource:///org/gnome/shell/misc/signals.js';

import { ClipboardImages } from '~/clipboard/clipboardImages.ts';
import {
  encodeAdd,
  encodeOperation,
  type ClipboardEntry,
  type TextEntry,
} from '~/clipboard/clipboardLog.ts';
import { ClipboardLogFile } from '~/clipboard/clipboardLogFile.ts';
import type { LinkPreview } from '~/clipboard/linkPreview.ts';
import { logger } from '~/core/logger.ts';

type StoreSignals = {
  changed: [];
  copied: [ClipboardEntry];
  'save-failed': [];
};

/** The copied texts and images, kept in a directory. */
export class ClipboardStore extends EventEmitter<StoreSignals> {
  /** Whether the saved entries are here. Clearing without them would lose the pinned ones. */
  loaded = false;

  /** By content, from the oldest to the newest. Copying or pinning an entry makes it the newest. */
  private readonly _entries = new Map<string, ClipboardEntry>();
  private readonly _log: ClipboardLogFile;
  private readonly _images: ClipboardImages;
  private readonly _loading = new Gio.Cancellable();
  private _nextId = 1;

  constructor(directory: string) {
    super();
    this._log = new ClipboardLogFile(directory, this._entries, () => this.emit('save-failed'));
    this._images = new ClipboardImages(GLib.build_filenamev([directory, 'clipboard-media']));
  }

  /** Never fails: a history that cannot be read starts empty. */
  async load(): Promise<void> {
    try {
      const log = await this._log.load(this._loading);
      const entries = await this._images.reconcile(log.entries);
      if (this._loading.is_cancelled()) return;

      for (const entry of entries) this._entries.set(entry.contentKey, entry);
      this._nextId = log.nextId;
      if (log.damaged || entries.length < log.entries.length) this._log.rewrite();
    } catch (error) {
      if (this._loading.is_cancelled()) return;

      logger.warn('Failed to load clipboard history:', { prefix: 'ClipboardHistory' }, error);
    }
    this.loaded = true;
    this.emit('changed');
  }

  destroy(): void {
    this._loading.cancel();
    this._log.destroy();
  }

  has(entry: ClipboardEntry): boolean {
    return this._entries.get(entry.contentKey) === entry;
  }

  /** The matching entries, from the newest to the oldest, with the pinned ones first. */
  search(query: string): ClipboardEntry[] {
    let entries = [...this._entries.values()].reverse();
    if (query) {
      const text = query.toLowerCase();
      entries = entries.filter((entry) => getSearchText(entry).includes(text));
    }
    return entries.sort((a, b) => Number(b.pinned) - Number(a.pinned));
  }

  addText(text: string): void {
    if (!text.trim()) return;

    const contentKey = `text:${text}`;
    const existing = this._entries.get(contentKey);
    if (existing) {
      this._renew(existing);
      return;
    }

    this._add({
      id: String(this._nextId++),
      kind: 'text',
      text,
      contentKey,
      timestamp: Date.now(),
      pinned: false,
    });
  }

  /** Fails when the data is not an image of that type or cannot be saved. */
  async addImage(mimeType: string, bytes: GLib.Bytes, cancellable: Gio.Cancellable): Promise<void> {
    const checksum = GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, bytes);
    const contentKey = `image:${mimeType}:${bytes.get_size()}-${checksum}`;
    const existing = this._entries.get(contentKey);
    if (existing) {
      this._renew(existing);
      return;
    }

    const id = String(this._nextId++);
    const filePath = await this._images.save(id, mimeType, bytes, cancellable);
    this._add({
      id,
      kind: 'image',
      text: 'Image',
      mimeType,
      filePath,
      contentKey,
      timestamp: Date.now(),
      pinned: false,
    });
  }

  setPreview(entry: TextEntry, preview: LinkPreview): void {
    entry.preview = preview;
    this.emit('changed');
  }

  togglePin(entry: ClipboardEntry): void {
    entry.pinned = !entry.pinned;
    this._makeNewest(entry, encodeOperation(entry.pinned ? 'pin' : 'unpin', entry));
  }

  remove(entry: ClipboardEntry): void {
    this._forget(entry);
    this._log.append(encodeOperation('delete', entry));
    this.emit('changed');
  }

  /** Removes everything but the pinned entries. */
  clear(): void {
    if (!this.loaded) return;

    for (const entry of this._entries.values()) {
      if (!entry.pinned) this._forget(entry);
    }
    this._log.rewrite();
    this.emit('changed');
  }

  private _add(entry: ClipboardEntry): void {
    this._makeNewest(entry, encodeAdd(entry));
    this.emit('copied', entry);
  }

  private _renew(entry: ClipboardEntry): void {
    const newest = [...this._entries.values()].at(-1);
    if (entry === newest) return;

    this._makeNewest(entry, encodeOperation('move', entry));
    this.emit('copied', entry);
  }

  private _makeNewest(entry: ClipboardEntry, operation: string): void {
    this._entries.delete(entry.contentKey);
    this._entries.set(entry.contentKey, entry);
    this._log.append(operation);
    this.emit('changed');
  }

  private _forget(entry: ClipboardEntry): void {
    this._entries.delete(entry.contentKey);
    this._log.forget();
    if (entry.kind === 'image') this._images.delete(entry.filePath);
  }
}

function getSearchText(entry: ClipboardEntry): string {
  return entry.kind === 'image' ? 'image imagem picture photo foto' : entry.text.toLowerCase();
}
