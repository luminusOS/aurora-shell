import type { ExtensionContext } from './core/context.ts';
import { LifecycleScope } from './core/lifecycleScope.ts';

export type DisplayRole = 'desktop' | 'mobile' | 'unknown';

export type RuntimeCapability =
  | 'touch'
  | 'accelerometer'
  | 'light-sensor'
  | 'proximity-sensor'
  | 'cellular'
  | 'backlight';

export type ModuleRuntimePolicy = {
  roles?: DisplayRole[];
  requires?: RuntimeCapability[];
  scope?: 'session' | 'monitor';
};

export type ModuleOption = {
  key?: string;
  hourKey?: string;
  minuteKey?: string;
  title: string;
  subtitle: string;
  type:
    | 'switch'
    | 'entry'
    | 'spin'
    | 'time'
    | 'shortcut'
    | 'select'
    | 'icon-select'
    | 'command-list'
    | 'brightness-calibration';
  min?: number;
  max?: number;
  resettable?: boolean;
  choices?: ModuleOptionChoice[];
};

export type ModuleOptionChoice = {
  value: string;
  title: string;
  iconName?: string;
};

export type ModuleManifest = {
  key: string;
  settingsKey: string;
  section: string;
  title: string;
  subtitle: string;
  options?: ModuleOption[];
  internalSettings?: string[];
  runtime?: ModuleRuntimePolicy;
};

export type ModuleDefinition = {
  manifest: ModuleManifest;
  factory: (context: ExtensionContext) => Module;
};

export function moduleSupportsRuntime(
  manifest: ModuleManifest,
  roles: ReadonlySet<DisplayRole>,
  capabilities: ReadonlySet<RuntimeCapability>,
): boolean {
  const supportedRoles = manifest.runtime?.roles || ['desktop'];
  if (!supportedRoles.some((role) => roles.has(role))) return false;

  const requiredCapabilities = manifest.runtime?.requires || [];
  for (const capability of requiredCapabilities) {
    if (!capabilities.has(capability)) return false;
  }

  return true;
}

export abstract class Module {
  /** Owns whatever the module has to undo in `disable()`. */
  protected readonly scope = new LifecycleScope();

  constructor(protected readonly context: ExtensionContext) {}

  abstract enable(): void;
  abstract disable(): void;
}
