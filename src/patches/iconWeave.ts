import { Module } from '~/module.ts';

import { IconWeaveInspector } from './iconWeaveInspector.ts';
import { installIconWeavePatches } from './iconWeavePatches.ts';
import { IconWeaveWindowRegistry } from './iconWeaveRegistry.ts';

export class IconWeave extends Module {
  override enable(): void {
    const registry = new IconWeaveWindowRegistry();
    const resolveNativeWindowApp = installIconWeavePatches(this.scope, registry.mappings);
    new IconWeaveInspector(this.scope, {
      registry,
      resolveNativeWindowApp,
      onMappingChanged: () => this.context.signals.emit('icons-woven'),
    });
  }

  override disable(): void {
    this.scope.dispose();
  }
}
