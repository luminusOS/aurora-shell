import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import type { OptionOf } from '~/module.ts';

const PREFS_CSS = `
.aurora-choice-card {
  padding: 2px;
  border-radius: 10px;
  border: 2px solid transparent;
  background: none;
  box-shadow: none;
  transition: border-color 150ms ease;
}

.aurora-choice-card:hover {
  border-color: color-mix(in srgb, currentColor 24%, transparent);
}

.aurora-choice-card:checked {
  border-color: var(--accent-bg-color);
}

.aurora-choice-frame {
  border-radius: 7px;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 12%, transparent);
}

.aurora-choice-check {
  min-width: 20px;
  min-height: 20px;
  margin: 6px;
  border-radius: 99px;
  background-color: var(--accent-bg-color);
  color: var(--accent-fg-color);
}

.aurora-choice-caption {
  font-weight: 500;
}

.aurora-choice-caption.selected {
  font-weight: 600;
}
`;

export type IllustrationContext = {
  extensionPath: string;
  styleManager: Adw.StyleManager;
  onDestroy: (cleanup: () => void) => void;
};

/** Installs preferences CSS for visual selection cards and removes it on window destroy. */
export function createIllustrationContext(
  window: Adw.PreferencesWindow,
  extensionPath: string,
): IllustrationContext {
  const display = window.get_display();
  const provider = new Gtk.CssProvider();
  provider.load_from_string(PREFS_CSS);
  Gtk.StyleContext.add_provider_for_display(
    display,
    provider,
    Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION,
  );

  const cleanups: (() => void)[] = [
    () => Gtk.StyleContext.remove_provider_for_display(display, provider),
  ];
  window.connect('destroy', () => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  });

  return {
    extensionPath,
    styleManager: Adw.StyleManager.get_default(),
    onDestroy: (cleanup) => cleanups.push(cleanup),
  };
}

/** Loads a light/dark SVG illustration and switches it automatically when the theme changes. */
function createIllustrationPicture(name: string, context: IllustrationContext): Gtk.Picture {
  const picture = new Gtk.Picture({
    content_fit: Gtk.ContentFit.COVER,
    can_shrink: true,
    height_request: 96,
    hexpand: true,
    accessible_role: Gtk.AccessibleRole.PRESENTATION,
  });

  const sync = (): void => {
    const suffix = context.styleManager.dark ? 'dark' : 'light';
    const path = `${context.extensionPath}/media/illustrations/${name}-${suffix}.svg`;
    picture.set_file(Gio.File.new_for_path(path));
  };
  const signalId = context.styleManager.connect('notify::dark', sync);
  context.onDestroy(() => context.styleManager.disconnect(signalId));
  sync();
  return picture;
}

/** Builds a discreet monochrome visual card selector matching GNOME HIG and Libadwaita. */
export function buildVisualSelectRow(
  option: OptionOf<'select'>,
  settings: Gio.Settings,
  context: IllustrationContext,
): Adw.PreferencesRow {
  const { key, title, subtitle, choices } = option;
  const header = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 2 });
  header.append(new Gtk.Label({ label: title, halign: Gtk.Align.START, xalign: 0 }));
  header.append(
    new Gtk.Label({
      label: subtitle,
      halign: Gtk.Align.START,
      xalign: 0,
      wrap: true,
      css_classes: ['subtitle', 'dimmed'],
    }),
  );

  const cards = new Gtk.Box({
    orientation: Gtk.Orientation.HORIZONTAL,
    spacing: 12,
    homogeneous: true,
  });

  const entries: {
    value: string;
    button: Gtk.ToggleButton;
    check: Gtk.Widget;
    caption: Gtk.Label;
  }[] = [];
  let firstButton: Gtk.ToggleButton | null = null;
  let syncing = false;

  for (const choice of choices) {
    const picture = createIllustrationPicture(choice.illustration!, context);
    picture.hexpand = true;

    const check = new Gtk.Image({
      icon_name: 'object-select-symbolic',
      pixel_size: 12,
      halign: Gtk.Align.START,
      valign: Gtk.Align.END,
      css_classes: ['aurora-choice-check'],
      accessible_role: Gtk.AccessibleRole.PRESENTATION,
    });

    const overlay = new Gtk.Overlay({
      child: picture,
      hexpand: true,
      overflow: Gtk.Overflow.HIDDEN,
      css_classes: ['aurora-choice-frame'],
    });
    overlay.add_overlay(check);

    const button = new Gtk.ToggleButton({
      child: overlay,
      css_classes: ['aurora-choice-card'],
      tooltip_text: choice.title,
    });
    button.update_property([Gtk.AccessibleProperty.LABEL], [choice.title]);
    if (firstButton) button.set_group(firstButton);
    else firstButton = button;

    const caption = new Gtk.Label({
      label: choice.title,
      halign: Gtk.Align.CENTER,
      css_classes: ['caption', 'aurora-choice-caption'],
    });
    const column = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 6,
      hexpand: true,
    });
    column.append(button);
    column.append(caption);
    cards.append(column);

    button.connect('toggled', () => {
      if (syncing || !button.active) return;
      if (settings.get_string(key) !== choice.value) settings.set_string(key, choice.value);
    });
    entries.push({ value: choice.value, button, check, caption });
  }

  const sync = (): void => {
    const current = settings.get_string(key);
    const matched = entries.find((entry) => entry.value === current) || entries[0]!;
    syncing = true;
    for (const entry of entries) {
      const isSelected = entry === matched;
      entry.button.active = isSelected;
      entry.check.visible = isSelected;
      if (isSelected) entry.caption.add_css_class('selected');
      else entry.caption.remove_css_class('selected');
    }
    syncing = false;
  };
  const changedId = settings.connect(`changed::${key}`, sync);
  context.onDestroy(() => settings.disconnect(changedId));
  sync();

  const content = new Gtk.Box({
    orientation: Gtk.Orientation.VERTICAL,
    spacing: 12,
    margin_top: 12,
    margin_bottom: 12,
    margin_start: 12,
    margin_end: 12,
  });
  content.append(header);
  content.append(cards);

  return new Adw.PreferencesRow({
    title,
    child: content,
    activatable: false,
    selectable: false,
  });
}
