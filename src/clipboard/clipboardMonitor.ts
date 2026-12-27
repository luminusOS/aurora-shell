import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';

import type { ClipboardEntry } from '~/clipboard/clipboardLog.ts';
import type { ClipboardStore } from '~/clipboard/clipboardStore.ts';
import { callAsync } from '~/core/callAsync.ts';
import { LifecycleScope } from '~/core/lifecycleScope.ts';
import { logger } from '~/core/logger.ts';
import { ManagedTimeout } from '~/core/mainLoop.ts';

const LOG_PREFIX = 'ClipboardMonitor';
const CLIPBOARD = Meta.SelectionType.SELECTION_CLIPBOARD;
const IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/tiff',
];
const TEXT_MIME_TYPES = ['text/plain;charset=utf-8', 'UTF8_STRING', 'text/plain', 'STRING'];
const SENSITIVE_MIME_TYPE = 'x-kde-passwordManagerHint';
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_PENDING_BYTES = 128 * 1024 * 1024;
const MAX_PENDING_CAPTURES = 32;
const READ_TIMEOUT_MS = 15_000;

type Capture = {
  readonly mimeType: string;
  readonly maxBytes: number;
  readonly startTime: number;
  readonly cancellable: Gio.Cancellable;
};

/** Saves what is copied, in order, and puts saved entries back on the clipboard. */
export class ClipboardMonitor {
  private readonly _scope = new LifecycleScope();
  private readonly _deadline = new ManagedTimeout(this._scope);
  private readonly _selection = global.display.get_selection();
  /** What is being read or saved. A cancelled capture takes up room until it stops. */
  private readonly _captures = new Set<Capture>();
  private _saved: Promise<void>;
  /** Whether the clipboard has a new copy that is not being read yet, for lack of room. */
  private _waiting = false;
  /** Whether what comes next is not a new copy, but an old one that returns to the clipboard. */
  private _puttingBack = false;
  private _restoring = new Gio.Cancellable();
  private _paused = false;

  /** Copies are read right away, but saved only after the store is loaded. */
  constructor(
    private readonly _store: ClipboardStore,
    loading: Promise<void>,
  ) {
    this._saved = loading;
    this._selection.connectObject(
      'owner-changed',
      (_selection: Meta.Selection, type: number, owner: Meta.SelectionSource | null) => {
        if (type === CLIPBOARD) this._followOwner(owner);
      },
      'owner-changed',
      () => {
        this._puttingBack = false;
      },
      GObject.ConnectFlags.AFTER,
      this,
    );
    this._scope.onDispose(() => this._selection.disconnectObject(this));
  }

  destroy(): void {
    this._scope.dispose();
    this._restoring.cancel();
    this.discardPendingCaptures();
  }

  get paused(): boolean {
    return this._paused;
  }

  setPaused(paused: boolean): void {
    this._paused = paused;
    if (paused) this.discardPendingCaptures();
  }

  discardPendingCaptures(): void {
    this._waiting = false;
    for (const { cancellable } of this._captures) cancellable.cancel();
  }

  /** Puts an entry on the clipboard, unless something is copied while its image is loaded. */
  async restore(entry: ClipboardEntry): Promise<void> {
    this._restoring.cancel();
    if (entry.kind === 'text') {
      this._setOwner('text/plain;charset=utf-8', new TextEncoder().encode(entry.text));
      return;
    }

    const cancellable = new Gio.Cancellable();
    this._restoring = cancellable;

    const file = Gio.File.new_for_path(entry.filePath);
    try {
      const bytes = await callAsync(
        (callback) => file.load_bytes_async(cancellable, callback),
        (result) => file.load_bytes_finish(result)[0],
      );
      if (!cancellable.is_cancelled()) this._setOwner(entry.mimeType, bytes);
    } catch (error) {
      if (cancellable.is_cancelled()) return;

      logger.warn('Failed to restore clipboard image:', { prefix: LOG_PREFIX }, error);
    }
  }

  private _setOwner(mimeType: string, bytes: GLib.Bytes | Uint8Array): void {
    this._waiting = false;
    this._puttingBack = true;
    this._selection.set_owner(CLIPBOARD, Meta.SelectionSourceMemory.new(mimeType, bytes));
  }

  private _followOwner(owner: Meta.SelectionSource | null): void {
    if (!owner) {
      // Mutter saves the last copy, and its own handler puts it back when the application closes.
      // That one is not marked as sensitive, and may have been removed or left out of the history.
      this._puttingBack = true;
      return;
    }
    if (this._puttingBack) return;

    this._restoring.cancel();
    this._waiting = !this._paused && !owner.get_mimetypes().includes(SENSITIVE_MIME_TYPE);
    this._capture();
  }

  /** Reads the latest copy as soon as there is room, because its application can close. */
  private _capture(): void {
    if (!this._waiting) return;

    const format = chooseFormat(this._selection.get_mimetypes(CLIPBOARD));
    if (format && !this._hasRoomFor(format.maxBytes)) return;

    this._waiting = false;
    if (!format) return;

    const capture = {
      ...format,
      startTime: GLib.get_monotonic_time(),
      cancellable: new Gio.Cancellable(),
    };
    this._captures.add(capture);
    const reading = this._read(capture);
    this._saved = this._saved.then(() => this._save(capture, reading));
  }

  private _hasRoomFor(bytes: number): boolean {
    if (this._captures.size >= MAX_PENDING_CAPTURES) return false;

    for (const { maxBytes } of this._captures) bytes += maxBytes;
    return bytes <= MAX_PENDING_BYTES;
  }

  private async _read({ mimeType, maxBytes, cancellable }: Capture): Promise<GLib.Bytes | null> {
    const output = Gio.MemoryOutputStream.new_resizable();
    try {
      await callAsync(
        (callback) =>
          this._selection.transfer_async(
            CLIPBOARD,
            mimeType,
            // One more byte tells whether there is too much data.
            maxBytes + 1,
            output,
            cancellable,
            callback,
          ),
        (result) => this._selection.transfer_finish(result),
      );
      output.close(null);
    } catch {
      // The application closed, does not answer or was too slow.
      return null;
    }

    const bytes = output.steal_as_bytes();
    return bytes.get_size() <= maxBytes ? bytes : null;
  }

  private async _save(capture: Capture, reading: Promise<GLib.Bytes | null>): Promise<void> {
    const { mimeType, startTime, cancellable } = capture;
    try {
      const elapsedMs = Math.round((GLib.get_monotonic_time() - startTime) / 1000);
      this._deadline.schedule(Math.max(0, READ_TIMEOUT_MS - elapsedMs), () => cancellable.cancel());
      const bytes = await reading;
      this._deadline.clear();
      if (!bytes || bytes.get_size() === 0 || cancellable.is_cancelled()) return;

      if (mimeType.startsWith('image/')) await this._store.addImage(mimeType, bytes, cancellable);
      else this._store.addText(new TextDecoder().decode(bytes.toArray()));
    } catch (error) {
      if (cancellable.is_cancelled()) return;

      logger.error('Failed to save what was copied:', { prefix: LOG_PREFIX }, error);
    } finally {
      this._captures.delete(capture);
      this._capture();
    }
  }
}

function chooseFormat(mimeTypes: string[]): Pick<Capture, 'mimeType' | 'maxBytes'> | null {
  const imageType =
    IMAGE_MIME_TYPES.find((type) => mimeTypes.includes(type)) ||
    mimeTypes.find((type) => type.startsWith('image/'));
  if (imageType) return { mimeType: imageType, maxBytes: MAX_IMAGE_BYTES };

  const textType = TEXT_MIME_TYPES.find((type) => mimeTypes.includes(type));
  return textType ? { mimeType: textType, maxBytes: MAX_TEXT_BYTES } : null;
}
