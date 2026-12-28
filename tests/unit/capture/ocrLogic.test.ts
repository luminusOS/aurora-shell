import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildWebSearchUri,
  chooseOcrLanguages,
  parseTesseractLanguages,
  parseTesseractTsv,
} from '~/capture/ocrLogic.ts';

test('OCR web search supports the configured engines and defaults to DuckDuckGo', () => {
  const text = '  Aurora OCR\ntexto & símbolos  ';
  const query = 'Aurora%20OCR%0Atexto%20%26%20s%C3%ADmbolos';
  assert.equal(buildWebSearchUri(text, 'duckduckgo'), `https://duckduckgo.com/?q=${query}`);
  assert.equal(buildWebSearchUri(text, 'google'), `https://www.google.com/search?q=${query}`);
  assert.equal(buildWebSearchUri(text, 'bing'), `https://www.bing.com/search?q=${query}`);
  assert.equal(buildWebSearchUri(text, 'invalid'), `https://duckduckgo.com/?q=${query}`);
});

test('OCR uses the configured languages that are installed', () => {
  const installed = ['eng', 'por', 'deu'];
  assert.deepEqual(chooseOcrLanguages('deu+missing', ['pt_BR.UTF-8'], installed), ['deu']);
  assert.deepEqual(chooseOcrLanguages('por+eng, deu por', [], installed), ['por', 'eng', 'deu']);
});

test('OCR falls back to the languages of the system and English', () => {
  const locale = ['pt_BR.UTF-8', 'pt_BR', 'pt', 'C'];
  assert.deepEqual(chooseOcrLanguages('', locale, ['eng', 'por']), ['por', 'eng']);
  assert.deepEqual(chooseOcrLanguages('missing', locale, ['eng', 'por']), ['por', 'eng']);
  assert.deepEqual(chooseOcrLanguages('', ['xx_YY'], ['fra']), ['fra']);
});

test('Tesseract language listing ignores its heading and malformed codes', () => {
  assert.deepEqual(
    parseTesseractLanguages(
      'List of available languages in /usr/share/tessdata (3):\npor\neng\nbad-code\n',
    ),
    ['eng', 'por'],
  );
});

test('OCR words are placed on the stage and grouped into lines', () => {
  const result = parseTesseractTsv(
    [
      'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext',
      '4\t1\t1\t1\t1\t0\t20\t10\t80\t20\t-1\t',
      '5\t1\t1\t1\t1\t1\t20\t10\t40\t20\t95\tHello',
      '5\t1\t1\t1\t1\t2\t70\t10\t30\t20\t90\tworld',
      '5\t1\t1\t1\t1\t3\t70\t10\t30\t20\t90\t ',
      '5\t1\t1\t1\t2\t1\t20\t40\t50\t20\t88\tAgain',
      'malformed',
    ].join('\n'),
    2,
    { x: 100, y: 50 },
  );
  assert.equal(result.text, 'Hello world\nAgain');
  assert.deepEqual(result.words, [
    { x: 110, y: 55, width: 20, height: 10 },
    { x: 135, y: 55, width: 15, height: 10 },
    { x: 110, y: 70, width: 25, height: 10 },
  ]);
});
