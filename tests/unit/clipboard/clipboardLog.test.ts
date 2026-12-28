import assert from 'node:assert/strict';
import test from 'node:test';

import {
  type ClipboardEntry,
  encodeAdd,
  encodeLog,
  encodeOperation,
  type ImageEntry,
  parseClipboardLog,
  type TextEntry,
} from '~/clipboard/clipboardLog.ts';

const textEntry = (id: number, text: string): TextEntry => ({
  id: String(id),
  kind: 'text',
  text,
  pinned: false,
  timestamp: id,
  contentKey: `text:${text}`,
});
const alpha = textEntry(1, 'alpha');
const beta = textEntry(2, 'beta');
const gamma = textEntry(3, 'gamma');
const image: ImageEntry = {
  id: '4',
  kind: 'image',
  text: 'Image',
  pinned: false,
  timestamp: 4,
  mimeType: 'image/png',
  filePath: '/tmp/aurora-clipboard-test.png',
  contentKey: 'image:image/png:4-deadbeef',
};

const addAll = (...entries: ClipboardEntry[]) => entries.map(encodeAdd).join('');

test('added entries come back complete, from the oldest to the newest', () => {
  assert.deepEqual(parseClipboardLog(addAll(alpha, image, beta)), {
    entries: [alpha, image, beta],
    nextId: 5,
    operations: 3,
    damaged: false,
  });
});

test('an empty log has no entries', () => {
  for (const source of ['', '\n'])
    assert.deepEqual(parseClipboardLog(source), {
      entries: [],
      nextId: 1,
      operations: 0,
      damaged: false,
    });
});

test('moving, pinning and unpinning make an entry the newest one', () => {
  const log = parseClipboardLog(
    addAll(alpha, beta, gamma, image) +
      encodeOperation('move', alpha) +
      encodeOperation('pin', gamma) +
      encodeOperation('pin', beta) +
      encodeOperation('unpin', beta) +
      encodeOperation('delete', image),
  );

  assert.deepEqual(log.entries, [alpha, { ...gamma, pinned: true }, beta]);
  assert.equal(log.operations, 9);
});

test('operations of deleted entries are ignored', () => {
  const log = parseClipboardLog(
    addAll(alpha) +
      encodeOperation('delete', alpha) +
      encodeOperation('pin', alpha) +
      encodeOperation('move', beta),
  );

  assert.deepEqual(log.entries, []);
  assert.equal(log.nextId, 2);
});

test('a log written again keeps order and pins, without other operations', () => {
  const entries = [beta, { ...image, pinned: true }, alpha];
  const operations = encodeLog(entries);

  assert.equal(operations.length, 4);
  assert.deepEqual(parseClipboardLog(operations.join('')).entries, entries);
});

test('link previews are not saved', () => {
  const link = { ...alpha, preview: { title: 'Title', description: '' } };

  assert.deepEqual(parseClipboardLog(encodeAdd(link)).entries, [alpha]);
});

test('a damaged log keeps the operations that can be read', () => {
  const cutOperation = encodeAdd(beta).slice(0, 20);
  const interrupted = parseClipboardLog(addAll(alpha) + cutOperation);
  assert.deepEqual(interrupted.entries, [alpha]);
  assert.equal(interrupted.damaged, true);

  const joined = parseClipboardLog(addAll(alpha) + cutOperation + addAll(beta, gamma));
  assert.deepEqual(joined.entries, [alpha, gamma]);
  assert.equal(joined.damaged, true);

  assert.equal(parseClipboardLog(addAll(alpha).trimEnd()).damaged, true);
});

test('incomplete operations do not take the others along', () => {
  for (const operation of [
    null,
    { op: 'add', id: '9', text: 'no kind', contentKey: 'text:no kind', timestamp: 9 },
    { op: 'add', id: '9', text: 'no key', kind: 'text', timestamp: 9 },
    { op: 'add', ...image, filePath: undefined },
  ]) {
    const log = parseClipboardLog(addAll(alpha) + JSON.stringify(operation) + '\n' + addAll(beta));
    assert.deepEqual(log.entries, [alpha, beta]);
    assert.equal(log.damaged, true);
  }
});

test('replay matches a reference that keeps two lists', () => {
  let randomState = 0x5eed1234;
  const random = (limit: number): number => {
    randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
    return randomState % limit;
  };

  let source = '';
  const pinned: ClipboardEntry[] = [];
  const history: ClipboardEntry[] = [];
  for (let index = 1; index <= 2_000; index++) {
    const entries = [...pinned, ...history];
    if (entries.length < 5 || random(10) < 4) {
      const entry =
        random(4) === 0 ? { ...image, id: String(index) } : textEntry(index, `${index}`);
      source += encodeAdd(entry);
      history.unshift(entry);
      continue;
    }

    const entry = entries[random(entries.length)]!;
    const operation = (['delete', 'move', 'pin', 'unpin'] as const)[random(4)]!;
    source += encodeOperation(operation, entry);
    const list = entry.pinned ? pinned : history;
    list.splice(list.indexOf(entry), 1);
    if (operation === 'delete') continue;

    if (operation !== 'move') entry.pinned = operation === 'pin';
    (entry.pinned ? pinned : history).unshift(entry);
  }

  const newestFirst = parseClipboardLog(source).entries.reverse();
  assert.deepEqual(
    newestFirst.filter((entry) => entry.pinned),
    pinned,
  );
  assert.deepEqual(
    newestFirst.filter((entry) => !entry.pinned),
    history,
  );
});

test('replaying a large log does not search through arrays', () => {
  const entries = Array.from({ length: 20_000 }, (_, index) => textEntry(index + 1, `${index}`));
  const source =
    addAll(...entries) + entries.map((entry) => encodeOperation('move', entry)).join('');

  const originalIndexOf = Array.prototype.indexOf;
  let searches = 0;
  Array.prototype.indexOf = function <T>(this: T[], searchElement: T, fromIndex?: number): number {
    searches++;
    return originalIndexOf.call(this, searchElement, fromIndex);
  };

  try {
    const log = parseClipboardLog(source);

    assert.equal(searches, 0);
    assert.equal(log.entries.length, entries.length);
    assert.equal(log.operations, 2 * entries.length);
  } finally {
    Array.prototype.indexOf = originalIndexOf;
  }
});
