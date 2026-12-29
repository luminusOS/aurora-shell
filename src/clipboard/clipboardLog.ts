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

const TEXT_FIELDS = ['id', 'text', 'contentKey'] as const;
const IMAGE_FIELDS = [...TEXT_FIELDS, 'mimeType', 'filePath'] as const;
const ADDED_FIELDS = ['op', 'kind', 'timestamp', ...IMAGE_FIELDS];

/** Reads a log, which has one operation per line. */
export function parseClipboardLog(source: string): ClipboardLog {
  // Every operation makes its entry the newest one, that is, the last one here.
  const entries = new Map<string, ClipboardEntry>();
  let nextId = 1;
  let operations = 0;
  let damaged = source !== '' && !source.endsWith('\n');

  for (const line of source.split('\n')) {
    if (!line) continue;

    operations++;
    const operation = parseOperation(line);
    if (!operation) {
      damaged = true;
      continue;
    }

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

/** Returns null for an operation that is cut or lacks something, which would fail later. */
function parseOperation(line: string): AddOperation | EntryOperation | null {
  let operation: any;
  try {
    operation = JSON.parse(line);
  } catch {
    return null;
  }

  if (operation?.op !== 'add') return operation;

  const fields = { text: TEXT_FIELDS, image: IMAGE_FIELDS }[operation.kind as string];
  return fields?.every((field) => typeof operation[field] === 'string') ? operation : null;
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
