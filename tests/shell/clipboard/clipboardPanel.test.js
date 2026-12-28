import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';

import {
  capture,
  getCard,
  getClipboardManager,
  holdMethod,
  listTexts,
  openPanel,
  readClipboard,
  runClipboardScenarios,
  setClipboardEnabled,
  waitForEntry,
} from '../support/clipboard.js';
import { createInput } from '../support/input.js';
import {
  ensureOverviewHidden,
  expect,
  EXTENSION_UUID,
  findTooltip,
  getAuroraSettings,
  waitForCondition,
  waitForExtension,
  waitForFrame,
} from '../support/testUtils.js';

let input = null;

function pressShortcut() {
  return input.press(Clutter.KEY_F8, Clutter.KEY_Super_L);
}

function expectSelected(text, action) {
  const { selected } = getClipboardManager().panel._list;
  expect(selected, `${action}: no card is selected`);
  expect(
    selected.entry.text === text,
    `${action}: "${selected.entry.text}" is selected instead of "${text}"`,
  );
  const { _items: cards } = getClipboardManager().panel._list;
  const withButtons = cards.filter((card) => card._removeButton.visible);
  expect(
    withButtons.length === 1 && withButtons[0] === selected,
    `${action}: the cards with buttons are ${withButtons.map((card) => card.entry.text)}`,
  );
}

function expectFocused(actor, action) {
  const focus = global.stage.get_key_focus();
  expect(focus === actor, `${action}: the focus is on ${focus}`);
}

/** The card that has the focus is always the selected one. */
function expectFocusedCard(text, action) {
  expectSelected(text, action);
  expectFocused(getCard(text), action);
}

function getSearch() {
  return getClipboardManager().panel._searchEntry.clutter_text;
}

function expectOpen(open, action) {
  const { panel } = getClipboardManager();
  expect(Boolean(panel) === open, `${action} left the panel ${panel ? 'open' : 'closed'}`);
}

function findDialog() {
  return Main.layoutManager.modalDialogGroup
    .get_children()
    .find((child) =>
      child.dialogLayout?._dialog.has_style_class_name('aurora-clipboard-clear-dialog'),
    );
}

function waitForDialog(open) {
  const group = Main.layoutManager.modalDialogGroup;
  return waitForCondition({
    evaluate: () => Boolean(findDialog()) === open,
    signals: [
      [group, 'child-added'],
      [group, 'child-removed'],
    ],
    description: `the dialog to be ${open ? 'open' : 'closed'}`,
  });
}

async function keyboardReachesEverything() {
  await openPanel('first', 'second', 'third');
  expectFocused(getSearch(), 'Opening');
  expectSelected('third', 'Opening');

  await input.press(Clutter.KEY_Down);
  expectSelected('second', 'Down in the search');
  await input.press(Clutter.KEY_Up);
  await input.press(Clutter.KEY_Up);
  expectSelected('third', 'Up in the search');
  expectFocused(getSearch(), 'Moving the selection');

  for (let step = 0; step < 3; step++) await input.press(Clutter.KEY_Tab);
  expectFocusedCard('third', 'Tab from the search');
  await input.press(Clutter.KEY_Down);
  expectFocusedCard('second', 'Down in the cards');
  await input.press(Clutter.KEY_p);
  expectFocusedCard('second', 'Pinning');
  expect(listTexts().join() === 'second,third,first', `Pinning left ${listTexts()}`);
  await input.press(Clutter.KEY_Delete);
  expectFocusedCard('third', 'Deleting');
  expect(listTexts().join() === 'third,first', `Deleting left ${listTexts()}`);
  await input.press(Clutter.KEY_Down);
  await input.press(Clutter.KEY_Tab);
  expectFocused(getSearch(), 'Tab from the last card');

  await input.press(Clutter.KEY_Tab);
  await input.press(Clutter.KEY_f, Clutter.KEY_Control_L);
  expectFocused(getSearch(), 'Ctrl+F');
  await input.press(Clutter.KEY_Escape);
  expectOpen(false, 'Escape');

  await openPanel();
  for (let step = 0; step < 3; step++) await input.press(Clutter.KEY_Tab);
  await input.press(Clutter.KEY_Down);
  await input.press(Clutter.KEY_Delete);
  expectFocusedCard('third', 'Deleting the last card');
  await input.press(Clutter.KEY_Delete);
  expect(listTexts().length === 0, `Deleting everything left ${listTexts()}`);
  expectFocused(getSearch(), 'Deleting everything');
}

async function searchFindsAndRestores() {
  await openPanel('first', 'second', 'third');
  await input.press(Clutter.KEY_Down);
  await input.press(Clutter.KEY_i);
  expectSelected('third', 'Searching');
  await input.press(Clutter.KEY_r);
  await input.press(Clutter.KEY_s);
  expectSelected('first', 'Searching for more');
  const { panel } = getClipboardManager();
  expect(panel._list._items.length === 1, 'The search shows other texts');

  await input.press(Clutter.KEY_x);
  expect(!panel._list.selected, 'Without results there is still a selection');
  const isEmpty = () => panel._list._box.first_child.has_style_class_name('aurora-clipboard-empty');
  expect(isEmpty(), 'Nothing says that there are no results');
  await input.press(Clutter.KEY_Return);
  expectOpen(true, 'Enter without results');
  await input.press(Clutter.KEY_BackSpace);
  expect(!isEmpty(), 'There are results, but the panel says that there are none');
  await input.press(Clutter.KEY_Return);
  expectOpen(false, 'Enter');
  const text = await readClipboard();
  expect(text === 'first', `Enter put "${text}" on the clipboard`);
  expect(listTexts().join() === 'third,second,first', `Enter left ${listTexts()}`);
}

async function selectedCardIsVisible() {
  const texts = Array.from({ length: 12 }, (_, index) => `${index}`);
  const { _list: list } = await openPanel(...texts);
  const waitUntilVisible = (text) =>
    waitForFrame(() => {
      const card = getCard(text).get_transformed_extents();
      return list.get_transformed_extents().contains_rect(card);
    }, `the list to scroll to "${text}"`);

  const moveToLast = async () => {
    for (let step = 1; step < texts.length; step++) await input.press(Clutter.KEY_Down);
    expectSelected('0', 'Moving to the last card');
    await waitUntilVisible('0');
  };

  await moveToLast();
  for (let step = 0; step < 3; step++) await input.press(Clutter.KEY_Tab);
  expectFocusedCard('11', 'Tab from the search');
  await waitUntilVisible('11');
  await moveToLast();
  await input.press(Clutter.KEY_p);
  expectFocusedCard('0', 'Pinning the last card');
  await waitUntilVisible('0');
}

async function openPanelFollowsTheHistory() {
  const panel = await openPanel('first', 'second', 'third');
  await input.press(Clutter.KEY_Down);
  await capture('fourth');
  expectSelected('second', 'Copying a text');
  expectFocused(getSearch(), 'Copying a text');
  getClipboardManager().remove(await waitForEntry('second'));
  expectSelected('first', 'Removing the selected text');
  getClipboardManager().clear();
  expect(!panel._list.selected, 'An empty history has a selection');
  await capture('fifth');
  expectSelected('fifth', 'Copying a text after clearing the history');
}

async function pointerUsesTheCards() {
  const button = new St.Button({ reactive: true, width: 40, height: 40 });
  let clicks = 0;
  button.connect('clicked', () => clicks++);
  Main.layoutManager.addTopChrome(button);
  try {
    const panel = await openPanel('first', 'second', 'third');
    await input.hover(getCard('second'));
    expectSelected('second', 'Hovering a card');
    expectFocused(getSearch(), 'Hovering a card');
    for (let step = 0; step < 3; step++) await input.press(Clutter.KEY_Tab);
    await input.hover(getCard('first'));
    expectFocusedCard('first', 'Hovering a card while another one has the focus');
    await input.hover(getCard('second'));
    await input.click(getCard('second')._pinButton);
    expect(listTexts().join() === 'second,third,first', `Pinning left ${listTexts()}`);
    expect(getCard('second')._buttons.visible, 'A pinned card does not show its pin');

    await input.hover(getCard('third'));
    await input.click(getCard('third')._removeButton);
    expect(listTexts().join() === 'second,first', `Removing left ${listTexts()}`);

    await input.click(panel._searchEntry);
    expectOpen(true, 'A click inside');
    await input.click(getCard('first'));
    expectOpen(false, 'A click on a card');
    const text = await readClipboard();
    expect(text === 'first', `A click on a card put "${text}" on the clipboard`);

    await openPanel();
    await input.click(button);
    expectOpen(false, 'A click outside');
    expect(clicks === 0, 'What is below the panel also got the click outside');
  } finally {
    button.destroy();
  }
}

async function menuActionsRunOnce() {
  const panel = await openPanel('first', 'second');
  const menuOf = async (text) => {
    await input.hover(getCard(text));
    await input.click(getCard(text)._menuButton);
    const { _menu: menu } = getCard(text);
    expect(menu.isOpen, `The menu of "${text}" did not open`);
    return menu;
  };
  const choose = async (menu, label) => {
    const item = menu._getMenuItems().find((menuItem) => menuItem.label.text === label);
    expect(item, `The menu has no "${label}"`);
    await input.click(item);
    // The panel leaves the action for later.
    await Scripting.waitLeisure();
  };

  await menuOf('first');
  await input.press(Clutter.KEY_Escape);
  expect(!getCard('first')._menu.isOpen, 'Escape did not close the menu');
  expectOpen(true, 'Escape in the menu');

  await choose(await menuOf('first'), 'Pin');
  expect(listTexts().join() === 'first,second', `Pin left ${listTexts()}`);
  expect((await waitForEntry('first')).pinned, 'Pin did not pin');
  await choose(await menuOf('first'), 'Unpin');
  expect(!(await waitForEntry('first')).pinned, 'Unpin did not unpin');
  await choose(await menuOf('second'), 'Delete');
  expect(listTexts().join() === 'first', `Delete left ${listTexts()}`);

  const actor = (await menuOf('first')).actor;
  panel._store.emit('changed');
  expect(!Main.uiGroup.get_children().includes(actor), 'A menu outlived its card');
  await choose(await menuOf('first'), 'Copy');
  expectOpen(false, 'Copy');
}

async function clearingAsksFirst() {
  const panel = await openPanel('first', 'second');
  await input.press(Clutter.KEY_Tab);
  await input.press(Clutter.KEY_Tab);
  await input.press(Clutter.KEY_Return);
  await waitForDialog(true);
  await pressShortcut();
  expect(findDialog(), 'The shortcut closed the dialog');
  await input.press(Clutter.KEY_Escape);
  await waitForDialog(false);
  expectOpen(true, 'The shortcut and Escape in the dialog');
  expect(listTexts().join() === 'second,first', `Cancelling left ${listTexts()}`);

  await input.click(panel._clearButton);
  await waitForDialog(true);
  const [clear, cancel] = findDialog().buttonLayout.get_children();
  expect(clear.has_style_class_name('destructive-action'), 'Clearing does not look dangerous');
  expectFocused(cancel, 'Opening the dialog');
  await input.click(clear);
  await waitForDialog(false);
  expectOpen(true, 'Clearing');
  expect(listTexts().length === 0, `Clearing left ${listTexts()}`);
  await input.press(Clutter.KEY_Escape);
  expectOpen(false, 'Escape after clearing');
}

async function historyThatIsLoadingCannotBeCleared() {
  await setClipboardEnabled(false);
  const loading = holdMethod(Gio.File.prototype, 'load_bytes_async');
  const enabled = setClipboardEnabled(true);
  await loading.started;
  const { _clearButton: button } = await openPanel();
  expect(!button.reactive, 'A history that is loading can be cleared');
  loading.release();
  await enabled;
  expect(button.reactive, 'A loaded history cannot be cleared');
}

async function shortcutOpensAndCloses() {
  await capture('text');
  await pressShortcut();
  expectOpen(true, 'The shortcut');
  await pressShortcut();
  expectOpen(false, 'The same shortcut');

  Main.overview.show();
  await waitForCondition({
    evaluate: () => Main.overview.visible && !Main.overview.animationInProgress,
    signals: [[Main.overview, 'shown']],
    description: 'the overview to be shown',
  });
  await pressShortcut();
  expectOpen(true, 'The shortcut in the overview');
  expectFocused(getSearch(), 'Opening in the overview');
  await input.press(Clutter.KEY_Escape);
  expectOpen(false, 'Escape in the overview');
  expect(Main.overview.visible, 'Escape also closed the overview');
  await ensureOverviewHidden();
}

async function buttonsHaveTooltips() {
  const panel = await openPanel('text');
  const [, pauseButton, clearButton] = panel.first_child.get_children();
  const waitForTooltip = (button, visible) => {
    const tooltip = findTooltip(Main.uiGroup, button);
    return waitForCondition({
      evaluate: () => tooltip.visible === visible,
      signals: [[tooltip, 'notify::visible']],
      description: `the tooltip "${tooltip.text}" to be ${visible ? 'visible' : 'hidden'}`,
    });
  };

  await input.press(Clutter.KEY_Tab);
  expectFocused(pauseButton, 'Tab from the search');
  await waitForTooltip(pauseButton, true);
  await input.press(Clutter.KEY_Return);
  const { text } = findTooltip(Main.uiGroup, pauseButton);
  expect(getClipboardManager().incognito, 'Enter did not pause the history');
  expect(text.startsWith('Resume'), `The tooltip of a paused history is "${text}"`);
  expect(pauseButton.accessible_name === text, 'The name of the button is not in its tooltip');
  await input.press(Clutter.KEY_Return);
  expect(!getClipboardManager().incognito, 'Enter did not resume the history');

  await input.press(Clutter.KEY_Tab);
  expectFocused(clearButton, 'Tab from the button that pauses');
  await waitForTooltip(pauseButton, false);
  await waitForTooltip(clearButton, true);

  const { gicon } = pauseButton.child;
  expect(gicon instanceof Gio.FileIcon, 'The icon of a private history is not the one of Aurora');
  expect(gicon.file.query_exists(null), 'The icon of a private history is missing');
  await Scripting.waitLeisure();
  await input.press(Clutter.KEY_Escape);
  expect(!findTooltip(Main.uiGroup, clearButton), 'A tooltip outlived the panel');
}

async function panelIsAboveAllButDialogs() {
  const panel = await openPanel('text');
  const children = Main.uiGroup.get_children();
  const position = children.indexOf(panel);
  for (const actor of [global.window_group, global.top_window_group, Main.layoutManager.panelBox])
    expect(position > children.indexOf(actor), `The panel is below ${actor}`);
  expect(
    position < children.indexOf(Main.layoutManager.modalDialogGroup),
    'The panel is above the dialogs',
  );
  Main.layoutManager.emit('monitors-changed');
  expectOpen(false, 'Changing the monitors');
}

async function disablingClosesEverything() {
  // The menu covers the other card, which is below the pointer once it closes.
  await openPanel('below', 'text');
  await input.hover(getCard('text'));
  await input.click(getCard('text')._menuButton);
  const { actor } = getCard('text')._menu;
  await input.hover(actor);
  await setClipboardEnabled(false);
  expect(!Main.uiGroup.get_children().includes(actor), 'A menu outlived the module');
  await setClipboardEnabled(true);

  const panel = await openPanel('text');
  await input.click(panel._clearButton);
  await waitForDialog(true);
  await setClipboardEnabled(false);
  expect(!findDialog(), 'The dialog outlived the module');
  await setClipboardEnabled(true);
}

/** Whatever is done in the panel, closing it leaves the Shell as it was. */
async function leavingNothingBehind(scenario) {
  const { modalCount, actionMode } = Main;
  const focus = global.stage.get_key_focus();
  const actors = Main.uiGroup.get_children();
  try {
    await scenario();
  } finally {
    // A scenario that failed may have left it disabled.
    await setClipboardEnabled(true);
    getClipboardManager().panel?.destroy();
  }
  expect(Main.modalCount === modalCount, `${Main.modalCount - modalCount} grabs were left`);
  expect(Main.actionMode === actionMode, `The mode of the Shell is ${Main.actionMode}`);
  expectFocused(focus, 'Closing the panel');
  const left = Main.uiGroup.get_children().filter((actor) => !actors.includes(actor));
  expect(left.length === 0, `These actors were left: ${left}`);
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  await ensureOverviewHidden();
  const settings = getAuroraSettings();
  for (const key of settings.settings_schema.list_keys())
    if (key.startsWith('module-') && key !== 'module-clipboard-history')
      settings.set_boolean(key, false);
  settings.set_strv('clipboard-history-shortcut', ['<Super>F8']);

  // The pointer starts in the hot corner, so the first motion would open the overview.
  const interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
  interfaceSettings.set_boolean('enable-hot-corners', false);
  input = createInput();
  await input.moveTo([200, 100]);

  await runClipboardScenarios(
    [
      keyboardReachesEverything,
      searchFindsAndRestores,
      selectedCardIsVisible,
      openPanelFollowsTheHistory,
      pointerUsesTheCards,
      menuActionsRunOnce,
      clearingAsksFirst,
      historyThatIsLoadingCannotBeCleared,
      shortcutOpensAndCloses,
      buttonsHaveTooltips,
      panelIsAboveAllButDialogs,
      disablingClosesEverything,
    ],
    leavingNothingBehind,
  );
}
