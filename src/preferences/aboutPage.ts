import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import type { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import { gettext as _ } from '~/shared/i18n.ts';

export const ABOUT_PAGE = 'about';

const REPOSITORY_URL = 'https://github.com/luminusOS/aurora-shell';

export function createAboutPage({ path, metadata }: ExtensionPreferences): Adw.PreferencesPage {
  const { name, url: website, 'version-name': version } = metadata;
  const header = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6 });
  header.append(
    new Gtk.Image({
      gicon: Gio.FileIcon.new(Gio.File.new_for_path(`${path}/media/aurora-shell-logo.svg`)),
      pixel_size: 128,
      accessible_role: Gtk.AccessibleRole.PRESENTATION,
    }),
  );
  header.append(new Gtk.Label({ label: name, css_classes: ['title-1'] }));
  header.append(
    new Gtk.Label({ label: _('Version %s').replace('%s', version!), css_classes: ['dimmed'] }),
  );

  const about = new Adw.PreferencesGroup();
  about.add(header);
  const links = new Adw.PreferencesGroup();
  links.add(createLinkRow(_('Website'), website!));
  links.add(createLinkRow(_('Source Code'), REPOSITORY_URL));
  links.add(createLinkRow(_('Report an Issue'), `${REPOSITORY_URL}/issues`));

  const page = new Adw.PreferencesPage({
    name: ABOUT_PAGE,
    title: _('About'),
    icon_name: 'help-about-symbolic',
  });
  page.add(about);
  page.add(links);
  return page;
}

function createLinkRow(title: string, uri: string): Adw.ActionRow {
  const row = new Adw.ActionRow({
    title,
    subtitle: uri.replace('https://', ''),
    activatable: true,
  });
  row.add_suffix(new Gtk.Image({ icon_name: 'adw-external-link-symbolic' }));
  row.connect('activated', () => {
    new Gtk.UriLauncher({ uri }).launch(row.get_root() as Gtk.Window, null, null);
  });
  return row;
}
