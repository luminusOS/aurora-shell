import assert from 'node:assert/strict';
import test from 'node:test';

import { isPipTitle } from '~/patches/pipTitle.ts';

test('recognizes supported PiP titles without matching unrelated windows', () => {
  assert.equal(isPipTitle('Picture-in-Picture'), true);
  assert.equal(isPipTitle('Picture in picture'), true);
  assert.equal(isPipTitle('Video title - PiP'), true);
  assert.equal(isPipTitle('Video title - Picture-in-Picture'), true);
  assert.equal(isPipTitle('Video title — Picture in picture'), true);
  assert.equal(isPipTitle('  PICTURE-IN-PICTURE  '), true);

  assert.equal(isPipTitle(null), false);
  assert.equal(isPipTitle('Picture editor'), false);
  assert.equal(isPipTitle('PiP settings'), false);
  assert.equal(isPipTitle('Video title - PiP controls'), false);
});
