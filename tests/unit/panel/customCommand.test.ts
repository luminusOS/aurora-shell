import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseCustomCommand, serializeCustomCommand } from '~/panel/customCommand.ts';

test('customCommand: parses label and command around the first separator', () => {
  assert.deepEqual(parseCustomCommand('Terminal | foot --working-directory=/tmp|logs'), {
    label: 'Terminal',
    command: 'foot --working-directory=/tmp|logs',
  });
  assert.equal(parseCustomCommand(''), null);
  assert.equal(parseCustomCommand('missing separator'), null);
  assert.equal(parseCustomCommand(' | missing label'), null);
  assert.equal(parseCustomCommand('missing command | '), null);
});

test('customCommand: serializes commands in the settings format', () => {
  assert.equal(
    serializeCustomCommand({ label: '  Terminal  ', command: '  ptyxis --new-window  ' }),
    'Terminal | ptyxis --new-window',
  );
});
