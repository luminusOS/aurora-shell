import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SettingsManager } from '~/core/settings.ts';
import { readDockOptions } from '~/dock/dockOptions.ts';

function readOptions(enabled: string[]) {
  return readDockOptions({
    getBoolean: (key: string) => enabled.includes(key),
    getString: (key: string) => key,
    getInt: () => 48,
  } as SettingsManager);
}

test('the mode of a dock follows its two switches', () => {
  assert.equal(readOptions([]).mode, 'autohide');
  assert.equal(readOptions(['dock-intellihide']).mode, 'intellihide');
  assert.equal(readOptions(['dock-always-show']).mode, 'always-show');
  assert.equal(readOptions(['dock-intellihide', 'dock-always-show']).mode, 'always-show');
});

test('icons without motion have no profile', () => {
  assert.equal(readOptions([]).motionProfile, null);
  assert.equal(readOptions(['dock-motion-enabled']).motionProfile, 'dock-motion-profile');
});
