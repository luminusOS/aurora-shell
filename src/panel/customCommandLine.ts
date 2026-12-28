import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export type CommandLine = { argv: string[]; environment: Map<string, string> };

function splitWords(raw: string): string[] {
  try {
    return GLib.shell_parse_argv(raw)[1] || [];
  } catch {
    // GLib rejects incomplete quoting while the command is being edited.
    return [];
  }
}

/** Splits a program with its arguments, which variables may precede, as in a shell. */
export function parseCustomCommandLine(raw: string): CommandLine | null {
  const words = splitWords(raw);
  const environment = new Map<string, string>();
  for (const [index, word] of words.entries()) {
    if (!word) return null;

    const assignment = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/su.exec(word);
    if (!assignment) return { argv: words.slice(index), environment };

    const [, name = '', value = ''] = assignment;
    environment.set(
      name,
      value.replace(/^\$HOME(?=\/|$)/u, () => GLib.get_home_dir()),
    );
  }
  return null;
}

export function runCommandLine({ argv, environment }: CommandLine): void {
  const launcher = new Gio.SubprocessLauncher({ flags: Gio.SubprocessFlags.NONE });
  for (const [name, value] of environment) launcher.setenv(name, value, true);
  launcher.spawnv(argv);
}
