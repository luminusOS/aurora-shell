import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
  encodeLog,
  parseClipboardLog,
  type ClipboardEntry,
  type ClipboardLog,
} from '~/clipboard/clipboardLog.ts';
import { callAsync } from '~/core/callAsync.ts';
import { isIOError } from '~/core/ioErrors.ts';
import { LifecycleScope } from '~/core/lifecycleScope.ts';
import { logger } from '~/core/logger.ts';
import { ManagedTimeout } from '~/core/mainLoop.ts';

/** An entry needs up to two operations. With this many more, the log is written again. */
const MAX_EXTRA_OPERATIONS = 500;
const WRITE_PRIORITY = GLib.PRIORITY_DEFAULT_IDLE;
const FAILURES_BEFORE_WARNING = 3;
const FIRST_RETRY_MS = 1000;
const LAST_RETRY_MS = 30_000;

/** Can outlive its log, which the Shell may open again right after closing it. */
let lastWrite: Promise<void> = Promise.resolve();

/**
 * Keeps the entries on disk, as a log that grows by one operation at a time.
 *
 * A failed write can leave part of an operation behind, so the next one replaces the whole log.
 */
export class ClipboardLogFile {
  private readonly _file: Gio.File;
  private readonly _scope = new LifecycleScope();
  private readonly _retry = new ManagedTimeout(this._scope);
  private _operations = 0;
  private _pending = '';
  private _outdated = false;
  private _mustForget = false;
  private _writing = false;
  private _failures = 0;

  constructor(
    private readonly _directory: string,
    private readonly _entries: ReadonlyMap<string, ClipboardEntry>,
    private readonly _warn: () => void,
  ) {
    this._file = Gio.File.new_build_filenamev([_directory, 'clipboard-history.log']);
  }

  async load(cancellable: Gio.Cancellable): Promise<ClipboardLog> {
    await lastWrite;

    let source = '';
    try {
      const contents = await callAsync(
        (callback) => this._file.load_bytes_async(cancellable, callback),
        (result) => this._file.load_bytes_finish(result)[0],
      );
      source = new TextDecoder().decode(contents.toArray());
    } catch (error) {
      if (!isIOError(error, Gio.IOErrorEnum.NOT_FOUND)) throw error;
    }

    const log = parseClipboardLog(source);
    this._operations = log.operations;
    return log;
  }

  append(operation: string): void {
    this._pending += operation;
    this._operations++;
    if (this._operations > 2 * this._entries.size + MAX_EXTRA_OPERATIONS) this._outdated = true;
    this._write();
  }

  /** Replaces the log with the current entries. */
  rewrite(): void {
    this._outdated = true;
    this._write();
  }

  /** Tells that the next write leaves something out, which may not stay on the disk. */
  forget(): void {
    this._mustForget = true;
  }

  destroy(): void {
    this._scope.dispose();
  }

  private _write(): void {
    if (this._writing || this._retry.active) return;

    lastWrite = this._writeEverything();
  }

  private async _writeEverything(): Promise<void> {
    this._writing = true;
    try {
      GLib.mkdir_with_parents(this._directory, 0o700);

      while (this._outdated || this._pending) {
        const operations = this._pending;
        this._pending = '';
        if (this._outdated) await this._replaceFile();
        else await this._appendToFile(operations);
      }
      this._failures = 0;
      this._mustForget = false;
    } catch (error) {
      this._outdated = true;
      this._retryLater(error);
    } finally {
      this._writing = false;
    }
  }

  private _retryLater(error: unknown): void {
    const delay = Math.min(FIRST_RETRY_MS * 2 ** this._failures, LAST_RETRY_MS);
    this._retry.schedule(delay, () => this._write());

    this._failures++;
    if (this._failures !== FAILURES_BEFORE_WARNING) return;

    logger.error('Failed to write clipboard history log:', { prefix: 'ClipboardHistory' }, error);
    this._warn();
  }

  private async _appendToFile(operations: string): Promise<void> {
    const output = await callAsync(
      (callback) =>
        this._file.append_to_async(Gio.FileCreateFlags.PRIVATE, WRITE_PRIORITY, null, callback),
      (result) => this._file.append_to_finish(result),
    );
    await writeAndClose(output, operations);
  }

  private async _replaceFile(): Promise<void> {
    try {
      await this._writeNewFile();
    } catch (error) {
      if (!this._mustForget) throw error;

      // On a full disk, this also makes room for the entries that are left.
      GLib.unlink(this._file.get_path()!);
      await this._writeNewFile();
    }
  }

  private async _writeNewFile(): Promise<void> {
    const operations = encodeLog(this._entries.values());
    this._operations = operations.length;
    this._outdated = false;

    const output = await callAsync(
      (callback) =>
        this._file.replace_async(
          null,
          false,
          Gio.FileCreateFlags.PRIVATE,
          WRITE_PRIORITY,
          null,
          callback,
        ),
      (result) => this._file.replace_finish(result),
    );
    await writeAndClose(output, operations.join(''));
  }
}

async function writeAndClose(output: Gio.FileOutputStream, operations: string): Promise<void> {
  const close = (cancellable: Gio.Cancellable | null) =>
    callAsync(
      (callback) => output.close_async(WRITE_PRIORITY, cancellable, callback),
      (result) => output.close_finish(result),
    );

  const input = Gio.MemoryInputStream.new_from_bytes(new TextEncoder().encode(operations));
  try {
    await callAsync(
      (callback) =>
        output.splice_async(
          input,
          Gio.OutputStreamSpliceFlags.CLOSE_SOURCE,
          WRITE_PRIORITY,
          null,
          callback,
        ),
      (result) => output.splice_finish(result),
    );
  } catch (error) {
    // Any other way to close it would replace the file with the part that fits on a full disk.
    const cancelled = new Gio.Cancellable();
    cancelled.cancel();
    await close(cancelled).catch(() => {});
    throw error;
  }
  await close(null);
}
