import { gettext as _ } from '~/shared/i18n.ts';

import { manifest as noOverview } from '~/patches/noOverview.manifest.ts';
import { manifest as pipOnTop } from '~/patches/pipOnTop.manifest.ts';
import { manifest as focusLaunchedWindows } from '~/patches/focusLaunchedWindows.manifest.ts';
import { manifest as captureTools } from '~/capture/captureTools.manifest.ts';
import { manifest as themeChanger } from '~/theme/themeChanger.manifest.ts';
import { manifest as shellBackgroundEffects } from '~/theme/shellBackgroundEffects.manifest.ts';
import { manifest as dock } from '~/dock/dock.manifest.ts';
import { manifest as auroraMenu } from '~/panel/auroraMenu.manifest.ts';
import { manifest as powerMenuAvatar } from '~/panel/powerMenuAvatar.manifest.ts';
import { manifest as volumeMixer } from '~/panel/volumeMixer/volumeMixer.manifest.ts';
import { manifest as externalBrightness } from '~/panel/externalBrightness/externalBrightness.manifest.ts';
import { manifest as lowBatteryPercentage } from '~/panel/lowBatteryPercentage.manifest.ts';
import { manifest as lockKeyIndicators } from '~/panel/lockKeyIndicators.manifest.ts';
import { manifest as xwaylandIndicator } from '~/patches/xwaylandIndicator.manifest.ts';
import { manifest as privacy } from '~/privacy/privacy.manifest.ts';
import { manifest as iconWeave } from '~/patches/iconWeave.manifest.ts';
import { manifest as appSearchTooltip } from '~/patches/appSearchTooltip.manifest.ts';
import { manifest as velaVpnQuickSettings } from '~/patches/velaVpnQuickSettings.manifest.ts';
import { manifest as autoThemeSwitcher } from '~/theme/autoThemeSwitcher.manifest.ts';
import { manifest as bluetoothMenu } from '~/panel/bluetoothMenu/bluetoothMenu.manifest.ts';
import { manifest as weatherClock } from '~/panel/clock/weatherClock/weatherClock.manifest.ts';
import { manifest as calendarReminders } from '~/panel/clock/calendarReminders/calendarReminders.manifest.ts';
import { manifest as trayIcons } from '~/desktop/trayIcons/trayIcons.manifest.ts';
import { manifest as clipboardHistory } from '~/clipboard/clipboardHistory.manifest.ts';
import { manifest as wiggleCursor } from '~/desktop/wiggleCursor/wiggleCursor.manifest.ts';

import type { ModuleManifest, PreferenceGroupMetadata } from '~/module.ts';

export type ModuleSection = {
  id: string;
  title: string;
  iconName: string;
  startsSection?: boolean;
  groups?: PreferenceGroupMetadata[];
};

/** The pages of the preferences. */
export function getSections(): ModuleSection[] {
  return [
    { id: 'dock', title: _('Dock'), iconName: 'aurora-dock-symbolic' },
    {
      id: 'top-bar',
      title: _('Top Bar'),
      iconName: 'aurora-top-bar-symbolic',
      groups: [
        { id: 'menu', title: _('Menu') },
        { id: 'clock', title: _('Clock and Calendar') },
        { id: 'tray', title: _('System Tray') },
        { id: 'indicators', title: _('Status Indicators') },
      ],
    },
    {
      id: 'quick-settings',
      title: _('Quick Settings'),
      iconName: 'aurora-quick-settings-symbolic',
      groups: [
        { id: 'media-display', title: _('Audio and Display') },
        { id: 'connectivity', title: _('Devices and Network') },
        { id: 'session', title: _('Session') },
      ],
    },
    {
      id: 'appearance',
      title: _('Appearance'),
      iconName: 'preferences-desktop-appearance-symbolic',
      startsSection: true,
      groups: [
        { id: 'frosted-glass', title: _('Frosted Glass') },
        { id: 'color-scheme', title: _('Color Scheme') },
        { id: 'icons', title: _('Icons') },
      ],
    },
    {
      id: 'behavior',
      title: _('Behavior'),
      iconName: 'preferences-desktop-multitasking-symbolic',
      groups: [
        { id: 'windows', title: _('Windows and Overview') },
        { id: 'pointer', title: _('Pointer and Indicators') },
      ],
    },
    {
      id: 'screenshots',
      title: _('Screenshots'),
      iconName: 'camera-photo-symbolic',
      startsSection: true,
    },
    {
      id: 'clipboard',
      title: _('Clipboard'),
      iconName: 'edit-paste-symbolic',
    },
    {
      id: 'privacy',
      title: _('Privacy'),
      iconName: 'preferences-system-privacy-symbolic',
    },
  ];
}

export const MODULE_CATALOG: readonly ModuleManifest[] = [
  noOverview,
  pipOnTop,
  focusLaunchedWindows,
  captureTools,
  themeChanger,
  shellBackgroundEffects,
  dock,
  auroraMenu,
  powerMenuAvatar,
  volumeMixer,
  externalBrightness,
  lowBatteryPercentage,
  lockKeyIndicators,
  xwaylandIndicator,
  privacy,
  iconWeave,
  appSearchTooltip,
  velaVpnQuickSettings,
  autoThemeSwitcher,
  bluetoothMenu,
  weatherClock,
  calendarReminders,
  trayIcons,
  clipboardHistory,
  wiggleCursor,
];

export type { ModuleManifest } from '~/module.ts';
