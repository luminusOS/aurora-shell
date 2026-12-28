import Gio from 'gi://Gio';

import { exportObject } from '~/core/exportObject.ts';
import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import {
  BRIGHTNESS_CALIBRATION_PATH,
  BRIGHTNESS_CALIBRATION_XML,
  type BrightnessCalibrationTargetTuple,
} from '~/shared/brightnessCalibrationProtocol.ts';

import type { ExternalDisplays } from './externalDisplays.ts';

const CALIBRATION_INFO = Gio.DBusInterfaceInfo.new_for_xml(BRIGHTNESS_CALIBRATION_XML);

/** Lists the external displays for the calibration preferences on the session bus. */
export function exportCalibrationTargets(scope: LifecycleScope, displays: ExternalDisplays): void {
  const exported = exportObject(scope, CALIBRATION_INFO, BRIGHTNESS_CALIBRATION_PATH, {
    GetTargets: (): BrightnessCalibrationTargetTuple[] =>
      displays.list.map(({ modelId, name, profile, reportedMax, isConfirmed }) => {
        const { min, max } = profile.mode === 'manual' ? profile : { min: 0, max: reportedMax };
        return [modelId, name, profile.mode, reportedMax, min, max, isConfirmed];
      }),
  });
  displays.connect('changed', () => exported.emit_signal('Changed', null));
}
