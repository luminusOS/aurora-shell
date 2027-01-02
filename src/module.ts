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

type Setting = { key: string };
type Range = { min: number; max: number };
type Choice = { value: string; title: string; illustration?: string };

export type PreferenceGroupMetadata = {
  id: string;
  title: string;
  description?: string;
};

/** What the preferences need to know for each type of option. */
type OptionDetails = {
  switch: Setting;
  entry: Setting;
  spin: Setting & Range & { resettable?: boolean };
  /** One with `visibleWhen` is hidden unless that setting has that value. */
  slider: Setting & Range & { visibleWhen?: { setting: string; value: string } };
  time: { hourKey: string; minuteKey: string };
  shortcut: Setting;
  select: Setting & { choices: Choice[] };
  'icon-select': Setting & { choices: (Choice & { iconName: string })[] };
  'command-list': Setting;
  'brightness-calibration': unknown;
};

type OptionType = keyof OptionDetails;

export type OptionOf<Type extends OptionType> = {
  type: Type;
  title: string;
  subtitle: string;
  group?: string;
} & OptionDetails[Type];

export type ModuleOption = { [Type in OptionType]: OptionOf<Type> }[OptionType];

export type ModuleManifest = {
  key: string;
  settingsKey: string;
  section: string;
  group?: string;
  layout?: 'sections';
  optionGroups?: PreferenceGroupMetadata[];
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

/** A feature that can be turned on once and off again. Turning it on later takes a new object. */
export abstract class Module {
  /** Owns whatever the module has to undo in `disable()`. */
  protected readonly scope = new LifecycleScope();

  constructor(protected readonly context: ExtensionContext) {}

  abstract enable(): void;
  abstract disable(): void;
}
