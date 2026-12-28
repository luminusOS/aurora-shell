import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isClipboardCode, parseClipboardUrl } from '~/clipboard/clipboardCardState.ts';

test('code is told from prose, and needs more than one line', () => {
  assert.equal(isClipboardCode('const value = 1;\nreturn value;'), true);
  assert.equal(isClipboardCode('const value = 1; return value;'), false);
  assert.equal(isClipboardCode('a normal sentence'), false);
  assert.equal(isClipboardCode('A paragraph of prose.\nAnother paragraph, just as long.'), false);
});

test('clipboard URL parsing strips query from display path and rejects whitespace', () => {
  assert.deepEqual(parseClipboardUrl('https://example.com/docs?q=1'), {
    host: 'example.com',
    path: '/docs',
  });
  assert.equal(parseClipboardUrl('https://example.com/a b'), null);
});

test('IP literals stay plain text, even inside HTTP and HTTPS URLs', () => {
  for (const text of ['192.0.2.1', 'https://192.0.2.1/status', 'http://[2001:db8::1]:80/'])
    assert.equal(parseClipboardUrl(text), null);
});
