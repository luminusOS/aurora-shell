import { gettext as _ } from '~/shared/i18n.ts';
import type { ModuleManifest } from '~/module.ts';

const CUSTOM_STYLE = { setting: 'shell-background-effects-style', value: 'custom' };

export const manifest: ModuleManifest = {
  key: 'shell-background-effects',
  settingsKey: 'module-shell-background-effects',
  section: 'appearance',
  title: _('Frosted Glass'),
  subtitle: _('Blurs what is behind the top bar, the dock and other parts of the Shell'),
  options: [
    {
      key: 'shell-background-effects-style',
      title: _('Style'),
      subtitle: _('How much of what is behind shows through'),
      type: 'select',
      choices: [
        { value: 'frosty', title: _('Frosty') },
        { value: 'glassy', title: _('Glassy') },
        { value: 'custom', title: _('Custom') },
      ],
    },
    {
      key: 'shell-background-effects-thickness',
      title: _('Frost Thickness'),
      subtitle: _('Thicker frost blurs more'),
      type: 'slider',
      visibleWhen: CUSTOM_STYLE,
      min: 0,
      max: 13,
    },
    {
      key: 'shell-background-effects-opacity',
      title: _('Glass Opacity'),
      subtitle: _('More opaque glass is easier to read on'),
      type: 'slider',
      visibleWhen: CUSTOM_STYLE,
      min: 0,
      max: 100,
    },
    {
      key: 'shell-background-effects-panel',
      title: _('Top Bar'),
      subtitle: _('Use the glass in the top bar'),
      type: 'switch',
    },
    {
      key: 'shell-background-effects-dock',
      title: _('Dock'),
      subtitle: _('Use the glass in the Aurora Dock'),
      type: 'switch',
    },
    {
      key: 'shell-background-effects-menu',
      title: _('Menus and Quick Settings'),
      subtitle: _('Use the glass in menus, the calendar and Quick Settings'),
      type: 'switch',
    },
    {
      key: 'shell-background-effects-notification',
      title: _('Notifications and OSD'),
      subtitle: _('Use the glass in notifications and on-screen displays'),
      type: 'switch',
    },
    {
      key: 'shell-background-effects-switcher',
      title: _('Window Switcher'),
      subtitle: _('Use the glass in Alt+Tab and similar switchers'),
      type: 'switch',
    },
    {
      key: 'shell-background-effects-overview',
      title: _('Overview'),
      subtitle: _('Show the blurred wallpaper behind the overview'),
      type: 'switch',
    },
    {
      key: 'shell-background-effects-window',
      title: _('Windows'),
      subtitle: _('Use the same blur in the applications that ask for one'),
      type: 'switch',
    },
  ],
};
