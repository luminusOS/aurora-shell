import Gio from 'gi://Gio';

import type { LifecycleScope } from '~/core/lifecycleScope.ts';
import { logger } from '~/core/logger.ts';

import type { CalendarEvent } from './calendarRemindersLogic.ts';
import { parseEvolutionReminderEntry } from './evolutionReminderParser.ts';

const SCHEMA_ID = 'org.gnome.evolution-data-server.calendar';
export const REMINDERS_KEY = 'reminders-past';
const DISPLAY_KEY = 'notify-enable-display';
const STALE_SECONDS = 60 * 60;

export function getEvolutionSettings(): Gio.Settings | null {
  const schema = Gio.SettingsSchemaSource.get_default()?.lookup(SCHEMA_ID, true);
  return schema ? new Gio.Settings({ settings_schema: schema }) : null;
}

/** Passes on the reminders of Evolution, which shows none itself until the scope ends. */
export function takeEvolutionReminders(
  scope: LifecycleScope,
  onReminder: (event: CalendarEvent) => void,
): void {
  const settings = getEvolutionSettings();
  if (!settings) {
    logger.warn(`Without ${SCHEMA_ID}, there are no reminders`, { prefix: 'CalendarReminders' });
    return;
  }

  settings.set_boolean(DISPLAY_KEY, false);
  // Logging out does not disable extensions, so the value found here may be the one set above.
  // Evolution shows them again even if the user did not want that, rather than never.
  scope.onDispose(() => settings.reset(DISPLAY_KEY));

  const seen = new Set<string>();
  const take = () => {
    const entries = settings.get_strv(REMINDERS_KEY);
    if (entries.length === 0) return;

    settings.set_strv(REMINDERS_KEY, []);

    const now = Date.now() / 1000;
    for (const entry of entries) {
      const reminder = parseEvolutionReminderEntry(entry);
      if (!reminder || seen.has(reminder.id)) continue;

      seen.add(reminder.id);
      if (now - reminder.triggerEpochSeconds <= STALE_SECONDS) onReminder(reminder.event);
    }
  };
  scope.connect(settings, `changed::${REMINDERS_KEY}`, take);
  take();
}
