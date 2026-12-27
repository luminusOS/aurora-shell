import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { ControlsState } from 'resource:///org/gnome/shell/ui/overviewControls.js';

import {
  AWAY,
  createDock,
  getDock,
  getEdge,
  isHidden,
  isShown,
  runDockScenarios,
  waitUntilHidden,
  waitUntilShown,
} from '../support/dock.js';
import {
  changeSettings,
  expect,
  waitForFrame,
  waitForLayout,
  waitForTiming,
} from '../support/testUtils.js';
import { openWindow } from '../support/windows.js';

const { controls } = Main.overview._overview;
const { appDisplay, _workspacesDisplay: workspaces, _stateAdjustment: state } = controls;
const stockDash = Main.overview.dash;

async function openOverview() {
  Main.overview.show();
  await waitForFrame(() => !Main.overview.animationInProgress, 'the overview to open');
  await waitForLayout();
}

async function closeOverview() {
  Main.overview.hide();
  await waitForFrame(() => !Main.overview.visible, 'the overview to close');
}

function getBounds(actor) {
  const extents = actor.get_transformed_extents();
  return [extents.get_x(), extents.get_y(), extents.get_width(), extents.get_height()];
}

function expectRoom({ container }, actor, description) {
  const [overlaps] = actor
    .get_transformed_extents()
    .intersection(container.get_transformed_extents());
  expect(!overlaps, `The dock covers ${description}: ${getBounds(container)}, ${getBounds(actor)}`);
}

async function replacesTheDashOfTheShell() {
  for (const position of ['bottom', 'left', 'right']) {
    const dock = await createDock({ 'dock-position': position });
    for (const time of ['first', 'second']) {
      Main.overview.show();
      await waitForLayout();
      expect(isShown(dock), `The ${position} dock is late the ${time} time`);
      await waitForFrame(() => !Main.overview.animationInProgress, 'the overview to open');
      expect(!stockDash.visible, 'The dash of the Shell shows too');
      expectRoom(dock, workspaces, `the windows from the ${position}`);
      await closeOverview();
      await waitUntilHidden(dock, 'the desktop');
    }
  }
}

async function opensTheApplications(input) {
  const dock = await createDock();
  const { showAppsButton } = dock.dash;
  const waitForState = async (target, isChecked) => {
    await waitForFrame(
      () => Main.overview.visible && state.value === target && showAppsButton.checked === isChecked,
      `the overview to go to ${target}`,
    );
    expect(stockDash.showAppsButton.checked === isChecked, 'The overview does not know the button');
    expect(isShown(dock), 'The dock goes away');
  };
  await openOverview();
  await input.click(showAppsButton);
  await waitForState(ControlsState.APP_GRID, true);
  expectRoom(dock, appDisplay, 'the applications');
  await input.click(showAppsButton);
  await waitForState(ControlsState.WINDOW_PICKER, false);
  await input.moveTo(AWAY);
  await closeOverview();

  await waitUntilHidden(dock, 'the desktop');
  await input.moveTo(getEdge(dock));
  await waitUntilShown(dock, 'a pointer at the edge');
  await input.click(showAppsButton);
  await waitForState(ControlsState.APP_GRID, true);

  changeSettings({ 'dock-position': 'left' });
  await waitForFrame(() => getDock().options.position === 'left', 'another dock');
  expect(getDock().dash.showAppsButton.checked, 'Another dock ignores the applications');
}

async function staysOutOfTheOverview(input) {
  let dock = await createDock({ 'dock-always-show': true, 'dock-show-in-overview': false });
  await waitUntilShown(dock, 'the desktop');
  await openOverview();
  expect(isHidden(dock) && !dock.container.visible, 'The dock enters the overview');
  await closeOverview();
  await waitUntilShown(dock, 'the desktop');

  dock = await createDock({ 'dock-show-in-overview': false });
  await openOverview();
  await input.moveTo(getEdge(dock));
  await waitForTiming(400, 'dwell of the edge');
  await input.moveTo(AWAY);
  await closeOverview();
  await waitForTiming(300, 'negative check: longer than the animation');
  expect(isHidden(dock), 'A pointer at the edge of the overview opens it later');
}

/** The windows change in the overview, and the dock is there when it closes. */
async function doesNotBlinkAfterTheOverview() {
  const dock = await createDock({ 'dock-intellihide': true });
  const window = await openWindow({ maximized: true });
  await waitUntilHidden(dock, 'the window');
  await openOverview();
  window.minimize();
  let blinks = 0;
  const id = global.stage.connect('before-paint', () => {
    if (!isShown(dock)) blinks++;
  });
  try {
    await closeOverview();
    await waitForTiming(600, 'negative check: longer than the settle delay and the animation');
  } finally {
    global.stage.disconnect(id);
  }
  expect(blinks === 0, `The dock leaves for ${blinks} frames`);
}

async function followsSettings() {
  await createDock({ 'dock-show-in-overview': false });
  await openOverview();
  const [, , width] = getBounds(workspaces);

  changeSettings({ 'dock-show-in-overview': true, 'dock-position': 'left' });
  await waitForFrame(() => getDock().options.showInOverview, 'the new settings');
  await waitForLayout();
  expect(isShown(getDock()), 'The dock does not enter the overview');
  expectRoom(getDock(), workspaces, 'the windows after a change');

  changeSettings({ 'dock-show-in-overview': false });
  await waitForFrame(() => !getDock().options.showInOverview, 'the old settings');
  await waitForLayout();
  expect(isHidden(getDock()), 'The dock does not leave the overview');
  expect(getBounds(workspaces)[2] === width, 'The dock keeps its room');
}

async function followsTheSizeOfTheDock() {
  const { container } = await createDock({ 'dock-position': 'left' });
  await openOverview();
  await waitForTiming(500, 'animation of the windows');
  const { width } = container;
  expect(getBounds(workspaces)[0] === width, 'The windows do not begin at the dock');
  changeSettings({ 'dock-icon-size': 32 });
  await waitForFrame(() => container.width < width, 'a thinner dock');
  await waitForTiming(500, 'animation of the icons');
  expect(getBounds(workspaces)[0] === container.width, 'The windows ignore a thinner dock');
}

async function givesTheOverviewBack() {
  const measure = async () => {
    await waitForTiming(500, 'animation of the windows');
    return getBounds(workspaces).join();
  };
  changeSettings({ 'module-dock': false });
  await openOverview();
  const before = await measure();
  await createDock({ 'dock-position': 'left' });
  expect((await measure()) !== before, 'The dock takes no room');
  changeSettings({ 'module-dock': false });
  const after = await measure();
  expect(after === before, `The windows are at ${after} instead of ${before}`);
  expect(stockDash.visible, 'The dash of the Shell does not come back');
}

async function leavesNothingBehind() {
  const listActors = () => Main.uiGroup.get_children();
  const before = listActors();
  for (const settings of [{ 'dock-intellihide': true }, { 'dock-always-show': true }]) {
    const dock = await createDock(settings);
    await waitUntilShown(dock, 'a free desktop');
    const { _unredirectInhibitor: inhibitor } = dock.dash;
    expect(inhibitor.inhibited, 'Windows may be drawn over the dock');
    expect(listActors().length > before.length, 'The dock has no actors');
    changeSettings({ 'module-dock': false });
    expect(!inhibitor.inhibited, 'A dock that is gone slows windows down');
    const rest = listActors().filter((actor) => !before.includes(actor));
    expect(rest.length === 0, `The dock leaves ${rest.map((actor) => actor.name || actor)}`);
  }
}

export function run() {
  return runDockScenarios([
    replacesTheDashOfTheShell,
    opensTheApplications,
    staysOutOfTheOverview,
    doesNotBlinkAfterTheOverview,
    followsSettings,
    followsTheSizeOfTheDock,
    givesTheOverviewBack,
    leavesNothingBehind,
  ]);
}
