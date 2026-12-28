const PIP_TITLE_SUFFIX = /(?:^|\s[-|:]\s)(?:picture[- ]in[- ]picture|pip)$/;

export function isPipTitle(title: string | null): boolean {
  if (!title) return false;

  const normalizedTitle = title
    .trim()
    .toLowerCase()
    .replace(/[\u2010-\u2015]/g, '-');
  return PIP_TITLE_SUFFIX.test(normalizedTitle);
}
