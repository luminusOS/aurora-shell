import assert from 'node:assert/strict';
import test from 'node:test';

import { escapeMarkup, highlightCodeMarkup } from '~/clipboard/codeHighlight.ts';

const highlight = (code: string) => highlightCodeMarkup(code, 'dark');

test('escapeMarkup escapes Pango-significant characters', () => {
  assert.equal(escapeMarkup('a < b && c > d'), 'a &lt; b &amp;&amp; c &gt; d');
});

test('highlights keywords with the keyword color', () => {
  const markup = highlight('const x = 1;');
  assert.match(markup, /<span foreground="#FFA348" weight="bold">const<\/span>/);
});

test('highlights numbers', () => {
  const markup = highlight('let n = 42;');
  assert.match(markup, /<span foreground="#A3AEE6">42<\/span>/);
});

test('highlights double and single quoted strings', () => {
  const markup = highlight('const s = "hello";');
  assert.match(markup, /<span foreground="#5BC8AF">"hello"<\/span>/);
  const single = highlight("x = 'hi'");
  assert.match(single, /<span foreground="#5BC8AF">'hi'<\/span>/);
});

test('highlights line and block comments', () => {
  const line = highlight('x = 1 // note');
  assert.match(line, /<span foreground="#B0B0B5">\/\/ note<\/span>/);
  const block = highlight('/* hi */ x');
  assert.match(block, /<span foreground="#B0B0B5">\/\* hi \*\/<\/span>/);
});

test('does not tokenize keywords inside strings', () => {
  const markup = highlight('"const return"');
  assert.match(markup, /<span foreground="#5BC8AF">"const return"<\/span>/);
  assert.doesNotMatch(markup, /weight="bold">const/);
});

test('escapes content inside highlighted tokens', () => {
  const markup = highlight('"a < b"');
  assert.match(markup, /"a &lt; b"/);
});

test('highlights function calls', () => {
  const markup = highlight('foo(1)');
  assert.match(markup, /<span foreground="#7DB5F5">foo<\/span>/);
});

test('keeps leading whitespace before a # comment outside the span', () => {
  const markup = highlight('  # comment');
  assert.match(markup, /^ {2}<span foreground="#B0B0B5"># comment<\/span>$/);
});

test('produces balanced spans for a multi-line snippet', () => {
  const code = 'function clamp(value, min, max) {\n  if (value < min) return min;\n}';
  const markup = highlight(code);
  const open = (markup.match(/<span/g) || []).length;
  const close = (markup.match(/<\/span>/g) || []).length;
  assert.equal(open, close);
  assert.doesNotMatch(markup, /<(?!\/?span)/);
});

function getLuminance(color: string): number {
  const [red, green, blue] = color
    .match(/[\da-f]{2}/gi)!
    .map((channel) => parseInt(channel, 16) / 255)
    .map((level) => (level <= 0.04045 ? level / 12.92 : ((level + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

test('every color is easy to read on the cards', () => {
  const code = 'return true(1) + "text" // note';
  for (const [variant, card] of [
    ['dark', '#404044'],
    ['light', '#f4f4f4'],
  ] as const) {
    const colors = highlightCodeMarkup(code, variant).match(/#[\dA-F]{6}/g)!;
    assert.equal(colors.length, 5);
    for (const color of colors) {
      const [low, high] = [getLuminance(color), getLuminance(card)].sort((a, b) => a - b);
      const contrast = (high! + 0.05) / (low! + 0.05);
      assert.ok(contrast >= 4.5, `${color} on ${card} has a contrast of ${contrast.toFixed(2)}`);
    }
  }
});
