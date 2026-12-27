import Adw from 'gi://Adw';
import type Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {
  parseCustomCommand,
  serializeCustomCommand,
  type CustomMenuCommand,
} from '~/panel/customCommand.ts';
import { parseCustomCommandLine } from '~/panel/customCommandLine.ts';
import { gettext as _, ngettext } from '~/shared/i18n.ts';

const COMMAND_ICON = 'utilities-terminal-symbolic';
const MOVE_TIME = 180;
const MOVE_DISTANCE = 12;

/** Builds the row of a setting that holds commands, which opens their list. */
export function buildCommandListRow(
  key: string,
  title: string,
  description: string,
  settings: Gio.Settings,
): Adw.ActionRow {
  const button = createIconButton('list-add-symbolic', _('Manage Commands'));
  const row = new Adw.ActionRow({ title, use_markup: false, activatable_widget: button });
  row.add_suffix(button);
  button.connect('clicked', () =>
    new CommandListDialog(settings, key, title, description).present(row),
  );

  const syncSubtitle = (): void => {
    const { length } = readCommands(settings, key);
    row.subtitle = length
      ? ngettext('%d custom command', '%d custom commands', length).replace('%d', String(length))
      : _('No custom commands');
  };
  settings.connect(`changed::${key}`, syncSubtitle);
  syncSubtitle();
  return row;
}

/** Lists the commands of a setting, to add, change, move and remove them. */
class CommandListDialog {
  private readonly _dialog: Adw.PreferencesDialog;
  private readonly _group: Adw.PreferencesGroup;
  private _rows: Adw.ActionRow[] = [];

  constructor(
    private readonly _settings: Gio.Settings,
    private readonly _key: string,
    title: string,
    description: string,
  ) {
    const addButton = createIconButton('list-add-symbolic', _('Add Command'));
    addButton.connect('clicked', () => this._edit(null, { label: '', command: '' }));
    this._group = new Adw.PreferencesGroup({
      title: _('Menu Commands'),
      description,
      header_suffix: addButton,
    });
    const page = new Adw.PreferencesPage({ title, icon_name: COMMAND_ICON });
    page.add(this._group);
    this._dialog = new Adw.PreferencesDialog({ title, content_width: 680, content_height: 520 });
    this._dialog.add(page);

    const changedId = _settings.connect(`changed::${_key}`, () => this._syncRows());
    this._dialog.connect('closed', () => _settings.disconnect(changedId));
    this._syncRows();
  }

  present(parent: Gtk.Widget): void {
    this._dialog.present(parent);
  }

  private _syncRows(): void {
    for (const row of this._rows) this._group.remove(row);
    const commands = readCommands(this._settings, this._key);
    this._rows = commands.length
      ? commands.map((command, index) =>
          this._createRow(command, index, index === commands.length - 1),
        )
      : [createEmptyRow()];
    for (const row of this._rows) this._group.add(row);
  }

  private _change(change: (commands: CustomMenuCommand[]) => void): void {
    const commands = readCommands(this._settings, this._key);
    change(commands);
    this._settings.set_strv(this._key, commands.map(serializeCustomCommand));
  }

  private _createRow(command: CustomMenuCommand, index: number, isLast: boolean): Adw.ActionRow {
    const buttons = new Gtk.Box({ valign: Gtk.Align.CENTER });
    const addButton = (iconName: string, tooltip: string, onClicked: () => void): Gtk.Button => {
      const button = createIconButton(iconName, tooltip);
      button.connect('clicked', onClicked);
      buttons.append(button);
      return button;
    };
    const moveUp = addButton('go-up-symbolic', _('Move Up'), () => this._move(index, index - 1));
    const moveDown = addButton('go-down-symbolic', _('Move Down'), () =>
      this._move(index, index + 1),
    );
    const edit = addButton('document-edit-symbolic', _('Edit Command'), () =>
      this._edit(index, command),
    );
    const remove = addButton('user-trash-symbolic', _('Remove Command'), () =>
      this._confirmRemoval(index, command),
    );
    moveUp.sensitive = index > 0;
    moveDown.sensitive = !isLast;
    remove.add_css_class('destructive-action');

    const row = new Adw.ActionRow({
      title: command.label,
      subtitle: command.command,
      subtitle_lines: 2,
      use_markup: false,
      activatable_widget: edit,
    });
    row.add_prefix(createIcon(COMMAND_ICON));
    row.add_suffix(buttons);
    return row;
  }

  private _move(from: number, to: number): void {
    this._change((commands) => commands.splice(to, 0, ...commands.splice(from, 1)));
    slideIn(this._rows[to]!, to > from ? 'margin_top' : 'margin_bottom');
  }

  /** Asks for a new command, or for changes to the one at an index. */
  private _edit(index: number | null, { label, command }: CustomMenuCommand): void {
    const isNew = index === null;
    const name = new Adw.EntryRow({ title: _('Name'), text: label, activates_default: true });
    const line = new Adw.EntryRow({ title: _('Command'), text: command, activates_default: true });
    line.add_prefix(createIcon(COMMAND_ICON));
    const fields = new Gtk.ListBox({
      selection_mode: Gtk.SelectionMode.NONE,
      css_classes: ['boxed-list'],
    });
    fields.append(name);
    fields.append(line);

    const help = new Gtk.Label({
      label: _(
        'Enter a program and its arguments. You can prefix it with NAME=value. Start a value with $HOME/ for a path in your home folder.',
      ),
      halign: Gtk.Align.START,
      wrap: true,
      css_classes: ['dim-label'],
    });
    const problem = new Gtk.Label({
      halign: Gtk.Align.START,
      margin_start: 12,
      margin_end: 12,
      wrap: true,
      css_classes: ['error'],
    });
    const saveButton = new Gtk.Button({
      label: isNew ? _('Add') : _('Save'),
      halign: Gtk.Align.CENTER,
      margin_top: 6,
      css_classes: ['pill', 'suggested-action'],
    });
    const form = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 6,
      margin_top: 18,
      margin_bottom: 18,
      margin_start: 18,
      margin_end: 18,
    });
    for (const widget of [help, fields, problem, saveButton]) form.append(widget);

    const view = new Adw.ToolbarView({ content: form });
    view.add_top_bar(new Adw.HeaderBar());
    const dialog = new Adw.Dialog({
      title: isNew ? _('Add Command') : _('Edit Command'),
      child: view,
      content_width: 480,
      default_widget: saveButton,
      follows_content_size: true,
    });

    const read = (): CustomMenuCommand => ({ label: name.text.trim(), command: line.text.trim() });
    const validate = (): void => {
      const entered = read();
      const hasSeparator = entered.label.includes('|');
      const isBroken = entered.command !== '' && !parseCustomCommandLine(entered.command);
      setError(name, hasSeparator);
      setError(line, isBroken);
      problem.visible = hasSeparator || isBroken;
      problem.label = hasSeparator
        ? _('The name cannot contain “|”')
        : _('Enter a program name and check that all quotes are closed.');
      saveButton.sensitive = entered.label !== '' && entered.command !== '' && !problem.visible;
    };
    name.connect('changed', validate);
    line.connect('changed', validate);
    validate();

    saveButton.connect('clicked', () => {
      this._change((commands) => commands.splice(isNew ? commands.length : index, 1, read()));
      dialog.close();
    });
    dialog.present(this._dialog);
    name.grab_focus();
  }

  private _confirmRemoval(index: number, { label }: CustomMenuCommand): void {
    const dialog = new Adw.AlertDialog({
      heading: _('Remove Command?'),
      body: _('“%s” will be removed from Aurora Menu.').replace('%s', label),
      close_response: 'cancel',
      default_response: 'remove',
      prefer_wide_layout: true,
    });
    dialog.add_response('cancel', _('Cancel'));
    dialog.add_response('remove', _('Remove'));
    dialog.set_response_appearance('remove', Adw.ResponseAppearance.DESTRUCTIVE);
    dialog.connect('response::remove', () => this._change((commands) => commands.splice(index, 1)));
    dialog.present(this._dialog);
  }
}

function readCommands(settings: Gio.Settings, key: string): CustomMenuCommand[] {
  return settings.get_strv(key).flatMap((raw) => parseCustomCommand(raw) || []);
}

function createEmptyRow(): Adw.ActionRow {
  const row = new Adw.ActionRow({
    title: _('No commands yet'),
    subtitle: _('Use Add Command to create a shortcut in Aurora Menu'),
    use_markup: false,
  });
  row.add_prefix(createIcon('view-list-symbolic'));
  return row;
}

/** Shows which row has moved, from the side where it was. */
function slideIn(row: Gtk.Widget, side: 'margin_top' | 'margin_bottom'): void {
  const target = Adw.CallbackAnimationTarget.new((distance) => {
    row[side] = Math.round(distance);
    row.opacity = 1 - (0.35 * distance) / MOVE_DISTANCE;
  });
  Adw.TimedAnimation.new(row, MOVE_DISTANCE, 0, MOVE_TIME, target).play();
}

function setError(row: Gtk.Widget, hasError: boolean): void {
  if (hasError) row.add_css_class('error');
  else row.remove_css_class('error');
}

function createIcon(iconName: string): Gtk.Image {
  return new Gtk.Image({ icon_name: iconName, valign: Gtk.Align.CENTER });
}

function createIconButton(iconName: string, tooltip: string): Gtk.Button {
  return new Gtk.Button({
    icon_name: iconName,
    tooltip_text: tooltip,
    valign: Gtk.Align.CENTER,
    css_classes: ['flat'],
  });
}
