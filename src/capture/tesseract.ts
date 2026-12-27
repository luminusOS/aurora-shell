import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { parseTesseractLanguages } from '~/capture/ocrLogic.ts';
import { callAsync } from '~/core/callAsync.ts';

/** Returns the languages Tesseract can read, which are none when it is not installed. */
export async function listOcrLanguages(cancellable: Gio.Cancellable): Promise<string[]> {
  if (!GLib.find_program_in_path('tesseract')) return [];

  const output = await runTesseract(
    ['--list-langs'],
    new GLib.Bytes(new Uint8Array()),
    cancellable,
  );
  return parseTesseractLanguages(output);
}

/** Returns the words found in a PNG image and their positions, as tab-separated values. */
export function recognizeText(
  png: GLib.Bytes,
  languages: readonly string[],
  cancellable: Gio.Cancellable,
): Promise<string> {
  const args = ['stdin', 'stdout', '-l', languages.join('+'), '--psm', '11', 'tsv'];
  return runTesseract(args, png, cancellable);
}

async function runTesseract(
  args: readonly string[],
  input: GLib.Bytes,
  cancellable: Gio.Cancellable,
): Promise<string> {
  const { STDIN_PIPE, STDOUT_PIPE, STDERR_PIPE } = Gio.SubprocessFlags;
  const subprocess = Gio.Subprocess.new(
    ['tesseract', ...args],
    STDIN_PIPE | STDOUT_PIPE | STDERR_PIPE,
  );
  try {
    const [, output, errors] = await callAsync(
      (callback) => subprocess.communicate_async(input, cancellable, callback),
      (result) => subprocess.communicate_finish(result),
    );
    if (!subprocess.get_successful()) throw new Error(decode(errors));

    return decode(output);
  } finally {
    subprocess.force_exit();
  }
}

function decode(bytes: GLib.Bytes | null): string {
  return bytes ? new TextDecoder().decode(bytes.toArray()) : '';
}
