import type { SettingsManager } from '~/core/settings.ts';
import { Dock } from '~/dock/dock.ts';
import { DOCK_POSITIONS, readDockOptions } from '~/dock/dockOptions.ts';
import type { MonitorDock } from '~/dock/monitorDock.ts';
import type { Module } from '~/module.ts';
import { action, type RuntimeAction } from './protocol.ts';

const MIN_ICON_SIZE = 16;
const MAX_ICON_SIZE = 64;
const POSITION_LABELS = { bottom: 'Bottom', left: 'Left', right: 'Right' };

export class DockDevTool {
  readonly key = 'dock';
  readonly title = 'Dock';

  constructor(
    private readonly _settings: SettingsManager,
    private readonly _getModule: (key: string) => Module | null,
  ) {}

  describe(): { details: string[]; actions: RuntimeAction[] } {
    const module = this._getModule('dock');
    const docks = module instanceof Dock ? module.docks : [];
    const isDisabled = !module;
    const { mode, position, maxIconSize } = readDockOptions(this._settings);
    const isAlwaysShown = mode === 'always-show';

    return {
      details: [
        isDisabled ? 'Dock disabled' : `${mode} · ${position} · icons up to ${maxIconSize} px`,
        ...docks.map(describeDock),
      ],
      actions: [
        ...docks.flatMap(createMonitorActions),
        action('revealAll', 'Reveal All', () => showDocks(docks), isDisabled),
        action('hideAll', 'Hide All', () => hideDocks(docks), isDisabled),
        action('triggerHotArea', 'Hot Area', () => revealDocks(docks), isDisabled),
        action(
          'dock-always-show',
          `Always Show: ${isAlwaysShown ? 'On' : 'Off'}`,
          () => this._settings.setBoolean('dock-always-show', !isAlwaysShown),
          isDisabled,
        ),
        action(
          'decreaseIconSize',
          'Smaller Icons',
          () => this._settings.setInt('dock-icon-size', maxIconSize - 1),
          isDisabled || maxIconSize === MIN_ICON_SIZE,
        ),
        action(
          'increaseIconSize',
          'Larger Icons',
          () => this._settings.setInt('dock-icon-size', maxIconSize + 1),
          isDisabled || maxIconSize === MAX_ICON_SIZE,
        ),
        ...DOCK_POSITIONS.map((candidate) =>
          action(
            `position-${candidate}`,
            POSITION_LABELS[candidate],
            () => this._settings.setString('dock-position', candidate),
            isDisabled,
            candidate === position,
          ),
        ),
      ],
    };
  }
}

function describeDock({ monitorIndex, dash, hotArea, intellihide }: MonitorDock): string {
  const states = [dash.visible ? 'visible' : 'hidden'];
  if (intellihide) states.push(intellihide.isBlocked ? 'blocked' : 'clear');
  if (hotArea?.reactive) states.push('hot area on');
  return `Monitor ${monitorIndex + 1}: ${states.join(' · ')}`;
}

function createMonitorActions(dock: MonitorDock): RuntimeAction[] {
  const id = `dock-monitor-${dock.monitorIndex}`;
  const label = `Monitor ${dock.monitorIndex + 1}`;
  return [
    action(`${id}-show`, `${label}: Show`, () => showDocks([dock])),
    action(`${id}-hide`, `${label}: Hide`, () => hideDocks([dock])),
    action(`${id}-hot-area`, `${label}: Hot Area`, () => revealDocks([dock]), !dock.hotArea),
  ];
}

function showDocks(docks: MonitorDock[]): void {
  for (const { visibility } of docks) visibility.show();
}

function hideDocks(docks: MonitorDock[]): void {
  for (const { visibility } of docks) visibility.hide();
}

function revealDocks(docks: MonitorDock[]): void {
  for (const dock of docks) dock.reveal();
}
