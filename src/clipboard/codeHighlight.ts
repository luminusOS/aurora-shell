/** Pango attributes, with colors that are easy to read on the cards of each variant. */
const STYLES = {
  dark: {
    comment: 'foreground="#B0B0B5"',
    string: 'foreground="#5BC8AF"',
    number: 'foreground="#A3AEE6"',
    constant: 'foreground="#A3AEE6"',
    keyword: 'foreground="#FFA348" weight="bold"',
    call: 'foreground="#7DB5F5"',
  },
  light: {
    comment: 'foreground="#6A6A6F"',
    string: 'foreground="#007A5E"',
    number: 'foreground="#4C58A8"',
    constant: 'foreground="#4C58A8"',
    keyword: 'foreground="#A84300" weight="bold"',
    call: 'foreground="#1A5FB4"',
  },
};

const KEYWORDS = [
  'function func fn def class interface enum struct trait impl return if else elif for foreach',
  'while do switch case default break continue import export from as const let var val public',
  'private protected static readonly final abstract async await yield new delete typeof',
  'instanceof in of this self super extends implements throw throws try catch finally with void',
  'namespace module package type using include require lambda pass raise except global nonlocal',
  'not and or is echo local then begin end match when where defer go select map mut use mod pub',
].join(' ');

/**
 * What most languages have in common, because a copied text does not tell its language.
 *
 * Comments and strings come first, so that nothing inside of them counts as another token.
 */
const TOKENS = new RegExp(
  [
    /(?<comment>\/\*[^]*?\*\/|\/\/.*|(?<=^|\s)#.*)/,
    /(?<string>(?<quote>["'`])(?:\\.|(?!\k<quote>)[^\\])*\k<quote>)/,
    /(?<number>\b(?:0[xX][\da-fA-F]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\b)/,
    /(?<constant>\b(?:true|false|null|None|True|False|nil|undefined|NaN)\b)/,
    new RegExp(`(?<keyword>\\b(?:${KEYWORDS.replaceAll(' ', '|')})\\b)`),
    /(?<call>[A-Za-z_]\w*(?=\s*\())/,
  ]
    .map(({ source }) => source)
    .join('|'),
  'gm',
);

export function escapeMarkup(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** Returns the code as Pango markup. */
export function highlightCodeMarkup(code: string, variant: keyof typeof STYLES): string {
  // The entities that escaping adds never look like a token.
  return escapeMarkup(code).replace(TOKENS, (token, ...args) => {
    const groups = args.at(-1) as Record<string, string | undefined>;
    const [, style] = Object.entries(STYLES[variant]).find(([kind]) => groups[kind])!;
    return `<span ${style}>${token}</span>`;
  });
}
