/* eslint camelcase: ["error", { properties: "never", allow: ["^script_"] }] */

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';
import * as Search from 'resource:///org/gnome/shell/ui/search.js';
import {
  ensureOverviewHidden,
  EXTENSION_UUID,
  getAuroraSettings,
  waitForExtension,
  waitForFrame,
  waitForModuleState,
  waitForTiming,
} from '../support/testUtils.js';

const MODULE_SETTING = 'module-app-search-tooltip';
const MODULE_KEY = 'app-search-tooltip';
const SEARCH_TEXT = 'Settings';

const AFTER_SHOW_DELAY_MS = 600;

function findVisibleTooltip() {
  return Main.uiGroup
    .get_children()
    .find(
      (actor) =>
        actor.visible &&
        actor.has_style_class_name &&
        actor.has_style_class_name('app-search-tooltip'),
    );
}

function findGridResults(actor) {
  if (actor instanceof Search.GridSearchResults) return actor._grid.get_children();
  return actor.get_children().flatMap(findGridResults);
}

function waitForTooltip(visible, description) {
  return waitForFrame(() => Boolean(findVisibleTooltip()) === visible, description);
}

function search(text) {
  const { _searchResults: searchResults } = Main.overview.searchController;
  Main.overview.searchEntry.set_text(text);
  return waitForFrame(
    () =>
      !searchResults.searchInProgress &&
      findGridResults(searchResults).find(
        (actor) => actor.mapped && actor.app && actor.app.get_name() === text,
      ),
    `the application ${text} in the search results`,
  );
}

function assertBelow(tooltip, result) {
  const [x, y] = result.get_transformed_position();
  const [width, height] = result.get_transformed_size();
  const center = tooltip.x + tooltip.width / 2;
  if (Math.abs(center - (x + width / 2)) > 1 || tooltip.y !== y + height + 4)
    throw new Error(`The tooltip is at ${tooltip.x},${tooltip.y}, away from its search result`);
}

export var METRICS = {};

export function init() {
  Scripting.defineScriptEvent('noStrayTooltip', 'No tooltip without a hovered search result');
  Scripting.defineScriptEvent('tooltipFollowsResult', 'The tooltip follows hover and key focus');
  Scripting.defineScriptEvent('tooltipCleared', 'Clearing the search hides the tooltip');
  Scripting.defineScriptEvent('lifecycleOk', 'A disabled module leaves the search results alone');
}

export async function run() {
  await waitForExtension(EXTENSION_UUID);
  const settings = getAuroraSettings();
  settings.set_boolean(MODULE_SETTING, true);
  await waitForModuleState(settings, MODULE_SETTING, MODULE_KEY, true);
  if (findVisibleTooltip()) throw new Error('A tooltip is visible at startup');
  Scripting.scriptEvent('noStrayTooltip');

  Main.overview.show();
  await waitForFrame(
    () => Main.overview.visible && !Main.overview.animationInProgress,
    'the overview to open',
  );

  let result = await search(SEARCH_TEXT);

  result.set_hover(true);
  await waitForTooltip(true, 'the tooltip of the hovered result');
  if (findVisibleTooltip().text !== SEARCH_TEXT) throw new Error('The tooltip has the wrong name');
  assertBelow(findVisibleTooltip(), result);
  result.set_hover(false);
  await waitForTooltip(false, 'the tooltip to close with the hover');

  result.grab_key_focus();
  await waitForTooltip(true, 'the tooltip of the focused result');
  global.stage.set_key_focus(null);
  await waitForTooltip(false, 'the tooltip to close with the key focus');

  result.set_hover(true);
  result.set_hover(false);
  await waitForTiming(AFTER_SHOW_DELAY_MS, 'the delay of a tooltip that was cancelled');
  if (findVisibleTooltip()) throw new Error('The tooltip of a result left in time still opened');
  Scripting.scriptEvent('tooltipFollowsResult');

  result.set_hover(true);
  await waitForTooltip(true, 'the tooltip before clearing the search');
  Main.overview.searchEntry.set_text('');
  await waitForTooltip(false, 'the tooltip to close with its result');
  Scripting.scriptEvent('tooltipCleared');

  settings.set_boolean(MODULE_SETTING, false);
  await waitForModuleState(settings, MODULE_SETTING, MODULE_KEY, false);
  result = await search(SEARCH_TEXT);
  result.set_hover(true);
  await waitForTiming(AFTER_SHOW_DELAY_MS, 'the delay of a tooltip that must not open');
  if (findVisibleTooltip()) throw new Error('A tooltip opened with the module disabled');
  settings.set_boolean(MODULE_SETTING, true);
  await waitForModuleState(settings, MODULE_SETTING, MODULE_KEY, true);
  await ensureOverviewHidden();
  Scripting.scriptEvent('lifecycleOk');
}

let _noStrayTooltip = false;
let _tooltipFollowsResult = false;
let _tooltipCleared = false;
let _lifecycleOk = false;

export function script_noStrayTooltip() {
  _noStrayTooltip = true;
}

export function script_tooltipFollowsResult() {
  _tooltipFollowsResult = true;
}

export function script_tooltipCleared() {
  _tooltipCleared = true;
}

export function script_lifecycleOk() {
  _lifecycleOk = true;
}

export function finish() {
  if (!_noStrayTooltip) throw new Error('The startup check did not run');
  if (!_tooltipFollowsResult) throw new Error('The tooltip did not follow the search result');
  if (!_tooltipCleared) throw new Error('The tooltip did not close with the search');
  if (!_lifecycleOk) throw new Error('The module left something behind when disabled');
}
