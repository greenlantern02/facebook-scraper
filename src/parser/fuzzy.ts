// ---------------------------------------------------------------------------
// Shared fuzzy/synonym matching helpers for the heuristic parser package.
//
// Plain regex only matches the exact wording someone thought to write into
// the pattern. This module adds three things regex can't give you cheaply:
//   - accent/case normalization ("Jerónimo" == "jeronimo")
//   - typo tolerance via edit distance ("departamiento" ~= "departamento")
//   - word-order tolerance via proximity search ("busco urgente un depa" ~=
//     "busco" near "depa")
// Still no network calls, no model, no training data — just less literal.
// ---------------------------------------------------------------------------

/** Lowercase and strip diacritics so accented/unaccented spellings compare equal. */
export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Standard Levenshtein edit distance. */
export function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;

  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[n];
}

/** How many typo'd characters we'll tolerate before a word no longer counts as a match — scaled so short/common words (where a 1-letter typo can spell a different real word, e.g. "casa"/"caza") stay strict. */
function maxEditDistanceFor(term: string): number {
  if (term.length <= 4) return 0;
  if (term.length <= 8) return 1;
  return 2;
}

// Pairs that sit one edit apart but mean OPPOSITE things in this domain, so
// edit-distance tolerance must never bridge them — "venta" (for sale) is one
// swapped letter from "renta" (for rent), and getting that wrong silently
// flips a sale listing into a rental instead of just missing a typo.
const NEVER_FUZZY_PAIRS: ReadonlySet<string> = new Set(['renta:venta', 'rento:vento', 'rentar:ventar']);

function isNeverFuzzyPair(a: string, b: string): boolean {
  return NEVER_FUZZY_PAIRS.has(`${a}:${b}`) || NEVER_FUZZY_PAIRS.has(`${b}:${a}`);
}

/** True if `word` is the same as, or a plausible typo of, `term`. Both are normalized first. */
export function fuzzyWordMatch(word: string, term: string): boolean {
  const w = normalize(word);
  const t = normalize(term);
  if (w === t) return true;
  if (isNeverFuzzyPair(w, t)) return false;
  if (Math.abs(w.length - t.length) > maxEditDistanceFor(t)) return false;
  return levenshtein(w, t) <= maxEditDistanceFor(t);
}

/** Split into lowercase, accent-stripped word tokens. */
export function tokenize(text: string): string[] {
  return normalize(text).match(/[a-z0-9]+/g) ?? [];
}

export interface OffsetToken {
  text: string;
  start: number;
  end: number;
}

/** Like `tokenize`, but keeps each token's original (un-normalized) text and its position in `text`, so a match can be reported back in the source's own casing/accents. */
export function tokenizeWithOffsets(text: string): OffsetToken[] {
  const tokens: OffsetToken[] = [];
  const re = /[A-Za-zÀ-ÿ0-9]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    tokens.push({ text: m[0], start: m.index, end: m.index + m[0].length });
  }
  return tokens;
}

/**
 * Like `fuzzyContainsAny`, but returns the matched span in the source text's
 * own casing/accents instead of the normalized token text — useful when the
 * match is shown to a user rather than just used as a boolean signal.
 */
export function fuzzyFindPhrase(
  text: string,
  terms: string[],
): { term: string; matchedText: string } | null {
  const tokens = tokenizeWithOffsets(text);
  for (const term of terms) {
    const termWords = term.split(/\s+/);
    for (let i = 0; i + termWords.length <= tokens.length; i++) {
      if (termWords.every((tw, j) => fuzzyWordMatch(tokens[i + j].text, tw))) {
        const start = tokens[i].start;
        const end = tokens[i + termWords.length - 1].end;
        return { term, matchedText: text.slice(start, end) };
      }
    }
  }
  return null;
}

/**
 * True if `text` contains a fuzzy match for any of `terms` (each term may be
 * a single word or a space-separated phrase, matched against consecutive
 * tokens). Typo/accent tolerant per word.
 */
export function fuzzyContainsAny(
  text: string,
  terms: string[],
): { term: string; matchedText: string } | null {
  const tokens = tokenize(text);
  for (const term of terms) {
    const termWords = term.split(/\s+/);
    if (termWords.length === 1) {
      const hit = tokens.find((tok) => fuzzyWordMatch(tok, term));
      if (hit) return { term, matchedText: hit };
      continue;
    }
    for (let i = 0; i + termWords.length <= tokens.length; i++) {
      if (termWords.every((tw, j) => fuzzyWordMatch(tokens[i + j], tw))) {
        return { term, matchedText: tokens.slice(i, i + termWords.length).join(' ') };
      }
    }
  }
  return null;
}

/** Token indices (in order) where a word fuzzily matches one of `terms`. */
function fuzzyFindPositions(tokens: string[], terms: string[]): number[] {
  const positions: number[] = [];
  tokens.forEach((tok, i) => {
    if (terms.some((t) => fuzzyWordMatch(tok, t))) positions.push(i);
  });
  return positions;
}

/**
 * True if a word matching `beforeTerms` appears shortly before (within
 * `maxGap` intervening words) a word matching `afterTerms`. Tolerant of
 * insertions between the two ("busco urgente departamento") that a literal
 * phrase regex would miss.
 */
export function fuzzyNear(
  text: string,
  beforeTerms: string[],
  afterTerms: string[],
  maxGap = 3,
): { matchedText: string } | null {
  const tokens = tokenize(text);
  const beforePositions = fuzzyFindPositions(tokens, beforeTerms);
  const afterPositions = fuzzyFindPositions(tokens, afterTerms);
  for (const b of beforePositions) {
    for (const a of afterPositions) {
      if (a > b && a - b <= maxGap + 1) {
        return { matchedText: tokens.slice(b, a + 1).join(' ') };
      }
    }
  }
  return null;
}
