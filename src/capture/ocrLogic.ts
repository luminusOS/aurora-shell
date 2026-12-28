import type { Point } from '~/capture/annotationModel.ts';
import type { Rectangle } from '~/shared/geometry.ts';

export type OcrResult = {
  text: string;
  words: Rectangle[];
};

const WORD_LEVEL = '5';

const DEFAULT_SEARCH_URL = 'https://duckduckgo.com/?q=';
const SEARCH_URLS: Readonly<Record<string, string>> = {
  google: 'https://www.google.com/search?q=',
  bing: 'https://www.bing.com/search?q=',
};

const TESSERACT_LANGUAGES: Readonly<Record<string, string>> = {
  ar: 'ara',
  de: 'deu',
  en: 'eng',
  es: 'spa',
  fr: 'fra',
  hi: 'hin',
  it: 'ita',
  ja: 'jpn',
  ko: 'kor',
  nl: 'nld',
  pl: 'pol',
  pt: 'por',
  ru: 'rus',
  tr: 'tur',
  uk: 'ukr',
  zh: 'chi_sim',
};

/** Reads the output of `tesseract --list-langs`: a heading, then one language per line. */
export function parseTesseractLanguages(output: string): string[] {
  return selectLanguageCodes(output.split('\n')).sort();
}

/** Prefers the configured languages, then the ones of the system together with English. */
export function chooseOcrLanguages(
  configured: string,
  localeNames: readonly string[],
  installed: readonly string[],
): string[] {
  const selectInstalled = (codes: readonly string[]): string[] =>
    selectLanguageCodes(codes).filter((code) => installed.includes(code));

  const chosen = selectInstalled(configured.split(/[+,\s]+/));
  if (chosen.length > 0) return chosen;

  const system = localeNames.map((name) => TESSERACT_LANGUAGES[name.split(/[-_.@]/)[0]!] || '');
  const automatic = selectInstalled([...system, 'eng']);
  return automatic.length > 0 ? automatic : installed.slice(0, 1);
}

/** Reads the words Tesseract found, placing them where the image is on the stage. */
export function parseTesseractTsv(tsv: string, scale: number, origin: Point): OcrResult {
  const words: Rectangle[] = [];
  const lines: string[] = [];
  let currentLine = '';

  for (const row of tsv.split('\n')) {
    const columns = row.split('\t');
    const text = columns[11]?.trim();
    if (columns[0] !== WORD_LEVEL || !text) continue;

    const [left, top, width, height] = columns.slice(6, 10).map((value) => Number(value) / scale);
    words.push({ x: origin.x + left!, y: origin.y + top!, width: width!, height: height! });

    const line = columns.slice(1, 5).join();
    if (line === currentLine) lines[lines.length - 1] += ` ${text}`;
    else lines.push(text);
    currentLine = line;
  }

  return { words, text: lines.join('\n') };
}

export function buildWebSearchUri(text: string, engine: string): string {
  return `${SEARCH_URLS[engine] || DEFAULT_SEARCH_URL}${encodeURIComponent(text.trim())}`;
}

function selectLanguageCodes(values: readonly string[]): string[] {
  const codes = values
    .map((value) => value.trim())
    .filter((value) => /^[A-Za-z0-9_]+$/.test(value));
  return [...new Set(codes)];
}
