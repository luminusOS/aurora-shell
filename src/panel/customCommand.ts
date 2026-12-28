export type CustomMenuCommand = {
  label: string;
  command: string;
};

export function parseCustomCommand(raw: string): CustomMenuCommand | null {
  const separator = raw.indexOf('|');
  if (separator < 0) return null;

  const label = raw.slice(0, separator).trim();
  const command = raw.slice(separator + 1).trim();
  return label && command ? { label, command } : null;
}

export function serializeCustomCommand(command: CustomMenuCommand): string {
  return `${command.label.trim()} | ${command.command.trim()}`;
}
