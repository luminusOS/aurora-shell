import type Gio from 'gi://Gio';
import type GioUnix from 'gi://GioUnix';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { logger } from '~/core/logger.ts';
import { watchWindows } from '~/shared/watchWindows.ts';

import {
  createIconWeaveCandidateMetadata,
  scoreIconWeaveCandidate,
  type IconWeaveCandidateMetadata,
} from './iconWeaveScoring.ts';
import { createIconWeaveResolutionKey, type IconWeaveWindowRegistry } from './iconWeaveRegistry.ts';

const MIN_MATCH_SCORE = 50;

/** Toolkits may set a provisional title first. Later ones describe what the window shows. */
const IDENTIFYING_TITLES = 2;

const LOG_PREFIX = 'IconWeave';

const BLACKLISTED_PREFIXES = [
  'org.gnome',
  'gnome-shell',
  'xdg',
  'org.mozilla',
  'teams-for-linux',
  'google-chrome',
];

const GENERIC_STEAM_APPS = ['steam.desktop', 'com.valvesoftware.steam.desktop'];

const ALLOWED_WINDOW_TYPES = [
  Meta.WindowType.NORMAL,
  Meta.WindowType.DIALOG,
  Meta.WindowType.MODAL_DIALOG,
];

type IconWeaveInspectorOptions = {
  registry: IconWeaveWindowRegistry;
  resolveNativeWindowApp: (window: Meta.Window) => Shell.App | null;
  onMappingChanged: () => void;
};

/** Finds the application of the windows that the Shell cannot associate with one. */
export class IconWeaveInspector {
  private readonly _candidateMetadata = new Map<string, IconWeaveCandidateMetadata>();

  constructor(
    scope: LifecycleScope,
    private readonly _options: IconWeaveInspectorOptions,
  ) {
    watchWindows(scope, (window, windowScope) => this._watchWindow(window, windowScope));
    scope.connect(Shell.AppSystem.get_default(), 'installed-changed', () =>
      this._handleInstalledChanged(),
    );
  }

  /** Wayland clients announce each part of the identity of a window only after creating it. */
  private _watchWindow(window: Meta.Window, scope: LifecycleScope): void {
    const match = () => this._matchWindow(window);

    // The Shell answers to these signals too, and only then has the new application.
    for (const signal of ['notify::wm-class', 'notify::gtk-application-id'] as const) {
      const id = window.connect_after(signal, match);
      scope.onDispose(() => window.disconnect(id));
    }

    let titles = 0;
    scope.connect(window, 'notify::title', () => {
      titles++;
      if (titles <= IDENTIFYING_TITLES) match();
    });
    scope.connect(window, 'unmanaged', () => this._options.registry.remove(window));
    match();
  }

  private _handleInstalledChanged(): void {
    const { registry } = this._options;
    const previousApps = new Set(registry.mappings.values());
    registry.clear();
    this._candidateMetadata.clear();
    if (previousApps.size > 0) this._announceChange(...previousApps);

    for (const window of global.display.list_all_windows()) this._matchWindow(window);
  }

  private _announceChange(...apps: Shell.App[]): void {
    this._options.onMappingChanged();
    Shell.WindowTracker.get_default().emit('tracked-windows-changed');
    for (const app of apps) app.emit('windows-changed');
  }

  private _matchWindow(window: Meta.Window): void {
    if (!ALLOWED_WINDOW_TYPES.includes(window.get_window_type())) return;

    const { registry, resolveNativeWindowApp } = this._options;
    const mappedApp = registry.mappings.get(window);
    const nativeApp = resolveNativeWindowApp(window);
    if (nativeApp && !isPlaceholderApp(nativeApp)) {
      if (mappedApp) {
        registry.remove(window);
        this._announceChange(mappedApp, nativeApp);
      }
      return;
    }

    const app = this._resolveApp(window);
    if (!app || app === mappedApp) return;

    registry.map(window, app);
    this._announceChange(app, ...(mappedApp ? [mappedApp] : []));
  }

  private _resolveApp(window: Meta.Window): Shell.App | null {
    const wmClass = window.get_wm_class() || '';
    const appId = window.get_gtk_application_id() || '';
    const title = window.get_title() || '';
    if (wmClass.toLowerCase() === appId.toLowerCase()) return null;
    if (BLACKLISTED_PREFIXES.some((prefix) => wmClass.toLowerCase().startsWith(prefix)))
      return null;

    const { registry } = this._options;
    const key = createIconWeaveResolutionKey(wmClass, appId, title);
    const resolvedId = registry.getResolvedApp(key);
    if (resolvedId === null) return null;
    if (resolvedId) return Shell.AppSystem.get_default().lookup_app(resolvedId);

    let app = this._findByIdentity([title, appId, wmClass]);
    if (!app && title) app = this._findBestCandidate(wmClass, appId, title);
    if (app || title) registry.setResolvedApp(key, app && app.get_id());

    logger.log(
      `title="${title}" wm_class="${wmClass}" app_id="${appId}": ${app ? app.get_id() : 'no match'}`,
      { prefix: LOG_PREFIX },
    );
    return app;
  }

  private _findByIdentity(identities: string[]): Shell.App | null {
    const appSystem = Shell.AppSystem.get_default();
    for (const identity of identities.filter(Boolean)) {
      const app =
        appSystem.lookup_app(`${identity}.desktop`) ||
        appSystem.lookup_app(`${identity.toLowerCase()}.desktop`);
      if (app) return app;
    }

    return null;
  }

  private _findBestCandidate(wmClass: string, appId: string, title: string): Shell.App | null {
    const appSystem = Shell.AppSystem.get_default();
    let bestApp: Shell.App | null = null;
    let bestScore = MIN_MATCH_SCORE - 1;

    for (const appInfo of appSystem.get_installed()) {
      const id = appInfo.get_id();
      const app = id && appSystem.lookup_app(id);
      if (!app) continue;

      const candidate = this._getCandidateMetadata(appInfo, id);
      const score = scoreIconWeaveCandidate({ candidate, wmClass, appId, title });
      if (score <= bestScore) continue;

      bestScore = score;
      bestApp = app;
    }

    return bestApp;
  }

  private _getCandidateMetadata(appInfo: Gio.AppInfo, id: string): IconWeaveCandidateMetadata {
    const cached = this._candidateMetadata.get(id);
    if (cached) return cached;

    const metadata = createIconWeaveCandidateMetadata(
      id,
      appInfo.get_name(),
      (appInfo as GioUnix.DesktopAppInfo).get_string('Exec') || '',
    );
    this._candidateMetadata.set(id, metadata);
    return metadata;
  }
}

/** The Shell gives windows without an application, and every Steam game, a generic one. */
function isPlaceholderApp(app: Shell.App): boolean {
  const id = app.get_id();
  return id.startsWith('window:') || GENERIC_STEAM_APPS.includes(id.toLowerCase());
}
