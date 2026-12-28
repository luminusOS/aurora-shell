import { createDock, getDock, waitUntilHidden, waitUntilShown } from '../../support/dock.js';
import {
  changeSettings,
  ensureOverviewHidden,
  expect,
  getAuroraSettings,
  waitForFrame,
} from '../../support/testUtils.js';

export async function exerciseDock(runAction, describe) {
  const run = (label) => runAction('dock', label);
  const getTool = async () => (await describe()).find(({ key }) => key === 'dock');
  const findAction = async (label) =>
    (await getTool()).actions.find((action) => action.label === label);

  await ensureOverviewHidden();
  const dock = await createDock();
  for (const [show, hide] of [
    ['Reveal All', 'Hide All'],
    ['Monitor 1: Show', 'Monitor 1: Hide'],
  ]) {
    await run(show);
    await waitUntilShown(dock, show);
    expect((await getTool()).details[1] === 'Monitor 1: visible', `${show} is not described`);
    await run(hide);
    await waitUntilHidden(dock, hide);
  }
  for (const label of ['Hot Area', 'Monitor 1: Hot Area']) {
    await run(label);
    await waitUntilShown(dock, label);
    await waitUntilHidden(dock, 'the end of the grace period');
  }

  for (const [label, mode] of [
    ['Always Show: Off', 'always-show'],
    ['Always Show: On', 'autohide'],
  ]) {
    await run(label);
    await waitForFrame(() => getDock().options.mode === mode, `the mode ${mode}`);
  }
  await run('Left');
  await waitForFrame(() => getDock().options.position === 'left', 'the dock at the left');
  expect((await findAction('Left')).active, 'The position is not marked');
  await run('Bottom');

  for (const [label, limit, next] of [
    ['Larger Icons', 64, 63],
    ['Smaller Icons', 16, 17],
  ]) {
    changeSettings({ 'dock-icon-size': next });
    await run(label);
    expect(getAuroraSettings().get_int('dock-icon-size') === limit, `${label} does nothing`);
    expect((await findAction(label)).disabled, `${label} goes beyond the limit`);
  }
  changeSettings({ 'module-dock': false });
  expect((await findAction('Reveal All')).disabled, 'It works without docks');
}
