import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import type { ModuleOption, OptionOf } from '~/module.ts';
import { buildBrightnessCalibrationRow } from '~/preferences/brightnessCalibration.ts';
import { buildCommandListRow } from '~/preferences/commandListEditor.ts';
import { buildVisualSelectRow, type IllustrationContext } from '~/preferences/illustrations.ts';
import { gettext as _ } from '~/shared/i18n.ts';

const { DEFAULT } = Gio.SettingsBindFlags;
const ICONS_PER_ROW = 6;

/** Builds the row that shows and changes the setting of an option. */
export function buildOptionRow(
  option: ModuleOption,
  settings: Gio.Settings,
  illustrations?: IllustrationContext,
): Gtk.Widget {
  const { title, subtitle } = option;
  switch (option.type) {
    case 'switch': {
      const row = new Adw.SwitchRow({ title, subtitle });
      settings.bind(option.key, row, 'active', DEFAULT);
      return row;
    }
    case 'entry': {
      const row = new Adw.EntryRow({ title });
      settings.bind(option.key, row, 'text', DEFAULT);
      return row;
    }
    case 'spin':
      return buildSpinRow(option, settings);
    case 'slider':
      return buildSliderRow(option, settings);
    case 'select':
      if (illustrations && option.choices.every((choice) => choice.illustration))
        return buildVisualSelectRow(option, settings, illustrations);
      return buildSelectRow(option, settings);
    case 'icon-select':
      return buildIconSelectRow(option, settings);
    case 'time':
      return buildTimeRow(option, settings);
    case 'shortcut':
      return buildShortcutRow(option, settings);
    case 'command-list':
      return buildCommandListRow(option.key, title, subtitle, settings);
    case 'brightness-calibration':
      return buildBrightnessCalibrationRow(title, subtitle, settings);
  }
}

/** Calls `callback` now and whenever the setting changes. */
function follow(settings: Gio.Settings, key: string, callback: () => void): void {
  settings.connect(`changed::${key}`, callback);
  callback();
}

function createAdjustment(lower: number, upper: number, pageIncrement: number): Gtk.Adjustment {
  return new Gtk.Adjustment({ lower, upper, step_increment: 1, page_increment: pageIncrement });
}

/** Puts a control at the end of a row, which a click on the row uses too. */
function createControlRow({ title, subtitle }: ModuleOption, control: Gtk.Widget): Adw.ActionRow {
  const row = new Adw.ActionRow({ title, subtitle, activatable_widget: control });
  control.valign = Gtk.Align.CENTER;
  row.add_suffix(control);
  return row;
}

function buildSpinRow(option: OptionOf<'spin'>, settings: Gio.Settings): Adw.SpinRow {
  const { key, title, subtitle, min, max } = option;
  const row = new Adw.SpinRow({ title, subtitle, adjustment: createAdjustment(min, max, 10) });
  settings.bind(key, row, 'value', DEFAULT);
  if (!option.resettable) return row;

  const resetButton = new Gtk.Button({
    icon_name: 'edit-undo-symbolic',
    tooltip_text: _('Reset to Default'),
    valign: Gtk.Align.CENTER,
    css_classes: ['flat'],
  });
  resetButton.connect('clicked', () => settings.reset(key));
  follow(settings, key, () => {
    resetButton.sensitive = settings.get_user_value(key) !== null;
  });
  row.add_suffix(resetButton);
  return row;
}

function buildSliderRow(option: OptionOf<'slider'>, settings: Gio.Settings): Adw.ActionRow {
  const { key, title, min, max, visibleWhen } = option;
  const scale = Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, min, max, 1);
  scale.round_digits = 0;
  scale.set_size_request(180, -1);
  scale.update_property([Gtk.AccessibleProperty.LABEL], [title]);
  scale.add_mark(min, Gtk.PositionType.BOTTOM, _('Less'));
  scale.add_mark(max, Gtk.PositionType.BOTTOM, _('More'));
  settings.bind(key, scale.adjustment, 'value', DEFAULT);

  const row = createControlRow(option, scale);
  if (visibleWhen)
    follow(settings, visibleWhen.setting, () => {
      row.visible = settings.get_string(visibleWhen.setting) === visibleWhen.value;
    });
  return row;
}

function buildSelectRow(option: OptionOf<'select'>, settings: Gio.Settings): Adw.ComboRow {
  const { key, title, subtitle, choices } = option;
  const values = choices.map(({ value }) => value);
  const row = new Adw.ComboRow({
    title,
    subtitle,
    model: Gtk.StringList.new(choices.map((choice) => choice.title)),
  });
  const getSelected = () => Math.max(0, values.indexOf(settings.get_string(key)));
  follow(settings, key, () => {
    row.selected = getSelected();
  });
  row.connect('notify::selected', () => {
    // A value that is not among the choices shows as the first one, but is kept.
    if (row.selected !== getSelected()) settings.set_string(key, values[row.selected]!);
  });
  return row;
}

function buildIconSelectRow(
  option: OptionOf<'icon-select'>,
  settings: Gio.Settings,
): Adw.ActionRow {
  const { key, choices } = option;
  const grid = new Gtk.Grid({
    column_spacing: 6,
    column_homogeneous: true,
    row_spacing: 6,
    margin_top: 6,
    margin_bottom: 6,
    margin_start: 6,
    margin_end: 6,
  });
  const popover = new Gtk.Popover({ child: grid });
  for (const [index, choice] of choices.entries()) {
    const button = new Gtk.Button({
      child: new Gtk.Image({ icon_name: choice.iconName, pixel_size: 24 }),
      tooltip_text: choice.title,
      width_request: 44,
      height_request: 44,
      css_classes: ['flat'],
    });
    button.connect('clicked', () => {
      settings.set_string(key, choice.value);
      popover.popdown();
    });
    grid.attach(button, index % ICONS_PER_ROW, Math.floor(index / ICONS_PER_ROW), 1, 1);
  }

  const image = new Gtk.Image({ pixel_size: 20 });
  const menuButton = new Gtk.MenuButton({ child: image, popover, css_classes: ['flat'] });
  follow(settings, key, () => {
    const value = settings.get_string(key);
    const selected = choices.find((choice) => choice.value === value) || choices[0]!;
    image.icon_name = selected.iconName;
    menuButton.tooltip_text = selected.title;
  });
  return createControlRow(option, menuButton);
}

function buildTimeRow(option: OptionOf<'time'>, settings: Gio.Settings): Adw.ActionRow {
  const createSpin = (key: string, label: string, max: number, pageIncrement: number) => {
    const spin = new Gtk.SpinButton({
      adjustment: createAdjustment(0, max, pageIncrement),
      orientation: Gtk.Orientation.VERTICAL,
      numeric: true,
      wrap: true,
    });
    spin.update_property([Gtk.AccessibleProperty.LABEL], [label]);
    settings.bind(key, spin, 'value', DEFAULT);
    return spin;
  };
  const box = new Gtk.Box({ spacing: 6, valign: Gtk.Align.CENTER });
  box.append(createSpin(option.hourKey, _('Hour'), 23, 1));
  box.append(new Gtk.Label({ label: ':' }));
  box.append(createSpin(option.minuteKey, _('Minute'), 59, 10));

  const row = new Adw.ActionRow({ title: option.title, subtitle: option.subtitle });
  row.add_suffix(box);
  return row;
}

function buildShortcutRow(option: OptionOf<'shortcut'>, settings: Gio.Settings): Adw.ActionRow {
  const { key } = option;
  const label = new Gtk.ShortcutLabel();
  const button = new Gtk.Button({ child: label });
  let isCapturing = false;

  const sync = () => {
    const [accelerator = ''] = settings.get_strv(key);
    label.accelerator = isCapturing ? '' : accelerator;
    label.disabled_text = isCapturing ? _('Press a shortcut…') : _('Disabled');
    if (isCapturing) button.add_css_class('accent');
    else button.remove_css_class('accent');
  };
  const setCapturing = (capturing: boolean) => {
    isCapturing = capturing;
    sync();
  };
  follow(settings, key, sync);
  button.connect('clicked', () => setCapturing(!isCapturing));

  const controller = new Gtk.EventControllerKey();
  controller.connect('key-pressed', (_controller, keyval, _keycode, state) => {
    if (!isCapturing) return Gdk.EVENT_PROPAGATE;

    const modifiers = state & Gtk.accelerator_get_default_mod_mask();
    if (keyval === Gdk.KEY_BackSpace || keyval === Gdk.KEY_Delete) settings.set_strv(key, []);
    else if (modifiers !== 0 && Gtk.accelerator_valid(keyval, modifiers))
      settings.set_strv(key, [Gtk.accelerator_name(keyval, modifiers)!]);
    else if (keyval !== Gdk.KEY_Escape) return Gdk.EVENT_STOP;

    setCapturing(false);
    return Gdk.EVENT_STOP;
  });
  button.add_controller(controller);
  return createControlRow(option, button);
}
