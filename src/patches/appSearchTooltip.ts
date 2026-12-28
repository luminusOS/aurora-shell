import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Search from 'resource:///org/gnome/shell/ui/search.js';

import { overrideMethod } from '~/core/overrideMethod.ts';
import { Module } from '~/module.ts';
import { SharedTooltip } from '~/shared/ui/sharedTooltip.ts';

/** Shows the full name of the search result that is hovered or focused, since the grid cuts it. */
export class AppSearchTooltip extends Module {
  override enable(): void {
    const tooltip = new SharedTooltip('app-search-tooltip');
    this.scope.onDispose(() => tooltip.destroy());
    this.scope.connect(Main.overview, 'hiding', () => tooltip.close());

    overrideMethod(
      this.scope,
      Search.GridSearchResults.prototype,
      '_addItem',
      (original) =>
        function (result) {
          original.call(this, result);
          const name = result.app ? result.app.get_name() : result.metaInfo?.name;
          if (name) tooltip.follow(result, name);
        },
    );
  }

  override disable(): void {
    this.scope.dispose();
  }
}
