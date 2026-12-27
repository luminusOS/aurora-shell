import assert from 'node:assert/strict';
import { test } from 'node:test';
import type Gio from 'gi://Gio';

import { isExternalStorage } from '~/dock/externalStorage.ts';

interface VolumeState {
  hasDrive: boolean;
  driveIsRemovable: boolean;
  mediaIsRemovable: boolean;
  canEject: boolean;
  canMount: boolean;
  mounted: boolean;
  shadowed: boolean;
}

function createVolume(state: Partial<VolumeState>): Gio.Volume {
  const drive = {
    is_removable: () => state.driveIsRemovable === true,
    is_media_removable: () => state.mediaIsRemovable === true,
    can_eject: () => state.canEject === true,
  };
  const mount = { is_shadowed: () => state.shadowed === true };
  return {
    get_drive: () => (state.hasDrive === false ? null : drive),
    get_mount: () => (state.mounted ? mount : null),
    can_mount: () => state.canMount === true,
  } as Gio.Volume;
}

test('mounted volumes are external storage when their drive or its media can be taken away', () => {
  assert.equal(isExternalStorage(createVolume({ driveIsRemovable: true, mounted: true })), true);
  assert.equal(isExternalStorage(createVolume({ mediaIsRemovable: true, mounted: true })), true);
  assert.equal(isExternalStorage(createVolume({ canEject: true, mounted: true })), true);
});

test('system volumes are not external storage', () => {
  assert.equal(isExternalStorage(createVolume({ mounted: true })), false);
  assert.equal(isExternalStorage(createVolume({ canMount: true })), false);
});

test('volumes without a drive, such as network ones, are not external storage', () => {
  assert.equal(isExternalStorage(createVolume({ hasDrive: false, mounted: true })), false);
});

test('unmounted volumes are external storage only while they can be mounted', () => {
  assert.equal(isExternalStorage(createVolume({ driveIsRemovable: true, canMount: true })), true);
  assert.equal(isExternalStorage(createVolume({ driveIsRemovable: true })), false);
});

test('volumes with a shadowed mount are not external storage', () => {
  const volume = createVolume({ driveIsRemovable: true, mounted: true, shadowed: true });
  assert.equal(isExternalStorage(volume), false);
});
