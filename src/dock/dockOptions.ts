import type { SettingsManager } from '~/core/settings.ts';
import type { MotionProfile } from '~/dock/motion/catalog.ts';

export const DOCK_POSITIONS = ['bottom', 'left', 'right'] as const;
export type DockPosition = (typeof DOCK_POSITIONS)[number];

/** What keeps a dock on the screen: everything, its use, or also a free place without windows. */
export type DockMode = 'always-show' | 'autohide' | 'intellihide';

export interface DockOptions {
  mode: DockMode;
  position: DockPosition;
  showInOverview: boolean;
  showOnAllMonitors: boolean;
  maxIconSize: number;
  showTrash: boolean;
  showExternalStorage: boolean;
  windowPreviews: boolean;
  /** How the icons react to the pointer, unless they stay still. */
  motionProfile: MotionProfile | null;
}

export function readDockOptions(settings: SettingsManager): DockOptions {
  return {
    mode: readMode(settings),
    position: settings.getString('dock-position') as DockPosition,
    showInOverview: settings.getBoolean('dock-show-in-overview'),
    showOnAllMonitors: settings.getBoolean('dock-show-on-all-monitors'),
    maxIconSize: settings.getInt('dock-icon-size'),
    showTrash: settings.getBoolean('dock-show-trash'),
    showExternalStorage: settings.getBoolean('dock-show-external-storage'),
    windowPreviews: settings.getBoolean('dock-window-previews'),
    motionProfile: settings.getBoolean('dock-motion-enabled')
      ? (settings.getString('dock-motion-profile') as MotionProfile)
      : null,
  };
}

function readMode(settings: SettingsManager): DockMode {
  if (settings.getBoolean('dock-always-show')) return 'always-show';

  return settings.getBoolean('dock-intellihide') ? 'intellihide' : 'autohide';
}
