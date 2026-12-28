import type { LinkPreview } from '~/clipboard/linkPreview.ts';

type Entry = {
  readonly id: string;
  /** What was copied. Copying the same content again gives the same key. */
  readonly contentKey: string;
  readonly text: string;
  readonly timestamp: number;
  pinned: boolean;
};

export type TextEntry = Entry & { readonly kind: 'text'; preview?: LinkPreview };

export type ImageEntry = Entry & {
  readonly kind: 'image';
  readonly mimeType: string;
  readonly filePath: string;
};

export type ClipboardEntry = TextEntry | ImageEntry;

type AddOperation = { op: 'add' } & (Omit<TextEntry, 'pinned'> | Omit<ImageEntry, 'pinned'>);
type EntryOperation = { op: 'delete' | 'move' | 'pin' | 'unpin'; id: string };

export type ClipboardLog = {
  /** From the oldest to the newest. */
  entries: ClipboardEntry[];
  nextId: number;
  operations: number;
  /** Whether part of the log cannot be read, as after a write that was interrupted. */
  damaged: boolean;
};

const ADDED_FIELDS = [
  'op',
  'id',
  'kind',
  'text',
  'timestamp',
  'contentKey',
  'mimeType',
  'filePath',
];

/** Reads a log, which has one operation per line. */
export function parseClipboardLog(source: string): ClipboardLog {
  // Every operation makes its entry the newest one, that is, the last one here.
  const entries = new Map<string, ClipboardEntry>();
  let nextId = 1;
  let operations = 0;
  let damaged = source !== '' && !source.endsWith('\n');

  for (const line of source.split('\n')) {
    if (!line) continue;

    let operation: AddOperation | EntryOperation;
    try {
      operation = JSON.parse(line);
    } catch {
      damaged = true;
      continue;
    }

    operations++;
    if (operation.op === 'add') {
      const { op: _op, ...fields } = operation;
      entries.set(fields.id, { ...fields, pinned: false });
      nextId = Math.max(nextId, Number(fields.id) + 1);
      continue;
    }

    const entry = entries.get(operation.id);
    if (!entry) continue;

    entries.delete(entry.id);
    if (operation.op === 'delete') continue;

    if (operation.op !== 'move') entry.pinned = operation.op === 'pin';
    entries.set(entry.id, entry);
  }

  return { entries: [...entries.values()], nextId, operations, damaged };
}

export function encodeAdd(entry: ClipboardEntry): string {
  return JSON.stringify({ op: 'add', ...entry }, ADDED_FIELDS) + '\n';
}

export function encodeOperation(op: EntryOperation['op'], entry: ClipboardEntry): string {
  return JSON.stringify({ op, id: entry.id }) + '\n';
}

/** The operations of a log that has nothing but these entries. */
export function encodeLog(entries: Iterable<ClipboardEntry>): string[] {
  const operations: string[] = [];
  for (const entry of entries) {
    operations.push(encodeAdd(entry));
    if (entry.pinned) operations.push(encodeOperation('pin', entry));
  }
  return operations;
}
