import type { FieldConfidence } from '../types';

export type RentPeriod = 'month' | 'week' | 'day';

export interface RentResult {
  rent: FieldConfidence<number>;
  rentPeriod: FieldConfidence<RentPeriod>;
}

// Range handling: when a rent is written as a range ($1200-1400, "$8,500 a
// $9,500") we report the LOWER bound. Rationale: for an apartment hunter the
// lower number is the realistic entry price to filter/sort on, and it never
// over-promises budget. The full matched range is kept in `.matchedText` so
// nothing is silently lost.
//
// USD handling: real Monterrey posts are peso-denominated and no USD-marked
// rent appeared in the sampled export, but Nuevo León is a border-adjacent
// state so USD posts are plausible. We detect them defensively and extract the
// raw number WITHOUT converting — inventing an exchange rate would silently
// corrupt every USD listing, worse than not converting. The currency stays
// visible because the USD marker is preserved inside `.matchedText`.
//
// Per-person handling: "$10,500 mensuales por persona", "c/u paga $5,000". We
// report the per-person figure AS-IS and never multiply by an inferred
// occupant count — the post rarely states how many people split it, so a
// multiplier would be a fabrication. The "por persona"/"c/u" marker is kept in
// `.matchedText` so a human sees the figure is per-head, not total.

const RENT_KEYWORDS =
  /\b(rent|asking|price|budget|monthly|renta|rento|rentar|mensual(?:es)?|pesos|mxn)\b/i;

/** Turn a raw money token ("1,200", "1.2k", "8 mil", "1200") into a number, or
 *  null. `suffix` is the matched thousands marker ("k" or "mil") if present;
 *  both mean ×1000. */
function parseAmount(digits: string, suffix?: string): number | null {
  const cleaned = digits.replace(/,/g, '');
  let n = Number.parseFloat(cleaned);
  if (!Number.isFinite(n)) return null;
  if (suffix) n *= 1000;
  n = Math.round(n);
  return n;
}

/** Rent values outside this band are almost certainly not a rent figure.
 *  Lower bound is loose because daily/weekly rates ($85/day) are legitimate. */
function plausibleRent(n: number): boolean {
  return n >= 40 && n <= 100000;
}

function detectPeriod(text: string): FieldConfidence<RentPeriod> {
  if (/(\/\s?wk\b|\/\s?week\b|per week|weekly|a week|\/\s?sem\b|semanal(?:es)?|a la semana|por semana)/i.test(text)) {
    const m = text.match(/(\/\s?wk\b|\/\s?week\b|per week|weekly|a week|\/\s?sem\b|semanal(?:es)?|a la semana|por semana)/i);
    return { value: 'week', confidence: 'high', matchedText: m?.[0]?.trim() };
  }
  if (/(\/\s?day\b|per day|per night|nightly|a day|a night|diari[oa]s?|al d[ií]a|por d[ií]a)/i.test(text)) {
    const m = text.match(/(\/\s?day\b|per day|per night|nightly|a day|a night|diari[oa]s?|al d[ií]a|por d[ií]a)/i);
    return { value: 'day', confidence: 'high', matchedText: m?.[0]?.trim() };
  }
  if (/(\/\s?mo\b|\/\s?month\b|per month|monthly|a month|\/\s?mes\b|al\s+mes|mensuales?|x\s?mes)/i.test(text)) {
    const m = text.match(
      /(\/\s?mo\b|\/\s?month\b|per month|monthly|a month|\/\s?mes\b|al\s+mes|mensuales?|x\s?mes)/i,
    );
    return { value: 'month', confidence: 'high', matchedText: m?.[0]?.trim() };
  }
  // Nothing stated: assume monthly (the overwhelmingly common case) but flag it low.
  return { value: 'month', confidence: 'low' };
}

interface Candidate {
  value: number;
  confidence: 'high' | 'medium' | 'low';
  matchedText: string;
}

// Digits plus an optional thousands marker: "k" or the spelled-out Spanish
// "mil" ("8 mil" = 8000, "$16 mil", "4 mil al mes"). The \b keeps "mil" from
// matching inside a longer word. Two capture groups: [digits, suffix].
const AMOUNT = '(\\d[\\d,]*(?:\\.\\d+)?)(?:\\s?(k|mil)\\b)?';

export function extractRent(text: string): RentResult {
  const rentPeriod = detectPeriod(text);
  const candidates: Candidate[] = [];

  // Phone-number regions, so bare-number matching can steer clear of them.
  const phoneRanges: Array<[number, number]> = [];
  const phoneScan = /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}/g;
  for (const pm of text.matchAll(phoneScan)) {
    phoneRanges.push([pm.index ?? 0, (pm.index ?? 0) + pm[0].length]);
  }

  // A. USD-denominated amounts: "$800 USD", "800 dlls", "800 dólares", "USD 800",
  //    "US$800". Extracted but NOT converted to pesos (see file header). Checked
  //    before the generic peso patterns so the USD marker is preserved in
  //    matchedText when a plain "$800" would otherwise win the same value.
  const usdMarker = '(?:usd|u\\.?s\\.?d\\.?|dlls?|dls|d[oó]lares?|dollars?)';
  const usdTrailingRe = new RegExp(`(\\$)?\\s?${AMOUNT}\\s?${usdMarker}\\b`, 'gi');
  for (const m of text.matchAll(usdTrailingRe)) {
    const val = parseAmount(m[2], m[3]);
    if (val === null || !plausibleRent(val)) continue;
    candidates.push({ value: val, confidence: 'high', matchedText: m[0].trim() });
  }
  const usdLeadingRe = new RegExp(`\\b(?:usd|us\\s?\\$)\\s?\\$?\\s?${AMOUNT}`, 'gi');
  for (const m of text.matchAll(usdLeadingRe)) {
    const val = parseAmount(m[1], m[2]);
    if (val === null || !plausibleRent(val)) continue;
    candidates.push({ value: val, confidence: 'high', matchedText: m[0].trim() });
  }

  // B. Per-person / split pricing. Report the per-person figure as-is; keep the
  //    marker in matchedText (see file header). Two shapes seen/anticipated:
  //    amount-then-marker ("$10,500 mensuales por persona", "5000 c/u") and
  //    marker-then-amount ("c/u paga $5,000", "cada uno $3,500"). The marker
  //    must sit next to the amount (only optional currency/period words between)
  //    so "cada una con su baño" — where "cada una" refers to rooms — can't match.
  const perPersonMarker = '(?:cada\\s+(?:un[oa]|quien)|c\\/u|c\\.u|por\\s+persona|x\\s?persona|por\\s+cabeza)';
  const perPersonAfterRe = new RegExp(
    `(\\$)?\\s?${AMOUNT}\\s?(?:pesos|mxn|mn)?\\s?(?:mensuales?|al\\s+mes|/\\s?mes|x\\s?mes)?\\s?${perPersonMarker}\\b`,
    'gi',
  );
  for (const m of text.matchAll(perPersonAfterRe)) {
    const val = parseAmount(m[2], m[3]);
    if (val === null || !plausibleRent(val)) continue;
    candidates.push({ value: val, confidence: 'high', matchedText: m[0].trim() });
  }
  const perPersonBeforeRe = new RegExp(
    `${perPersonMarker}\\s+(?:paga(?:n|r[aá]n?)?\\s+)?(\\$)?\\s?${AMOUNT}`,
    'gi',
  );
  for (const m of text.matchAll(perPersonBeforeRe)) {
    const val = parseAmount(m[2], m[3]);
    if (val === null || !plausibleRent(val)) continue;
    candidates.push({ value: val, confidence: 'high', matchedText: m[0].trim() });
  }

  // 1. Ranges: "$1200-1400", "$1200 to $1400", "1800-2000/mo". Take lower bound.
  const rangeRe = new RegExp(
    `(\\$)?\\s?${AMOUNT}(?:\\s?[-–]\\s?|\\s+(?:to|a)\\s+)(\\$)?\\s?${AMOUNT}\\s?(?:/?\\s?(?:per\\s)?(mo|month|wk|week|day|night)s?\\b)?`,
    'gi',
  );
  for (const m of text.matchAll(rangeRe)) {
    const hasDollar = Boolean(m[1] || m[4]);
    const hasPeriod = Boolean(m[7]);
    const lower = parseAmount(m[2], m[3]);
    const upper = parseAmount(m[5], m[6]);
    if (lower === null || upper === null) continue;
    if (!plausibleRent(lower) || !plausibleRent(upper)) continue;
    if (upper < lower) continue;
    // A bare "555-1234" looking like a phone number: require $, period, or rent context.
    const hasContext = hasDollar || hasPeriod || RENT_KEYWORDS.test(text);
    if (!hasContext) continue;
    candidates.push({
      value: lower,
      confidence: hasDollar || hasPeriod ? 'high' : 'medium',
      matchedText: m[0].trim(),
    });
  }

  // 2. Amount followed by a period suffix: "1200/mo", "1.2k/month", "1200 per month",
  //    or Spanish "8500/mes", "8500 al mes", "8500 mensuales", "8500 x mes".
  const periodRe = new RegExp(
    `(\\$)?\\s?${AMOUNT}\\s?(?:/|\\s)?\\s?(?:per\\s|al\\s|x\\s)?(mo|month|wk|week|day|night|mes(?:uales?)?)s?\\b`,
    'gi',
  );
  for (const m of text.matchAll(periodRe)) {
    const val = parseAmount(m[2], m[3]);
    if (val === null || !plausibleRent(val)) continue;
    candidates.push({ value: val, confidence: 'high', matchedText: m[0].trim() });
  }

  // 3. Dollar-sign amounts: "$1,200", "$1.2k", "$1200", "$8,500 MXN", "$8,500 pesos".
  const dollarRe = new RegExp(`\\$\\s?${AMOUNT}(?:\\s?(?:mxn|mn|pesos))?`, 'gi');
  for (const m of text.matchAll(dollarRe)) {
    const val = parseAmount(m[1], m[2]);
    if (val === null || !plausibleRent(val)) continue;
    candidates.push({ value: val, confidence: 'high', matchedText: m[0].trim() });
  }

  // 3b. Peso/MXN amounts without a dollar sign: "8500 pesos", "8500 MXN".
  const pesosRe = new RegExp(`${AMOUNT}\\s?(?:mxn|mn|pesos)\\b`, 'gi');
  for (const m of text.matchAll(pesosRe)) {
    const val = parseAmount(m[1], m[2]);
    if (val === null || !plausibleRent(val)) continue;
    candidates.push({ value: val, confidence: 'high', matchedText: m[0].trim() });
  }

  // 4. Rent keyword directly followed by a number: "rent: 1200", "rent is 1200",
  //    or Spanish "renta $8,500", "se renta en $8,500", "renta: 8500".
  const keywordRe = new RegExp(
    `\\b(rent|asking|price|budget|renta|rento|se\\s+renta(?:\\s+en)?)\\b[:\\s]*(?:is\\s|of\\s|en\\s|=\\s?)?(\\$)?\\s?${AMOUNT}`,
    'gi',
  );
  for (const m of text.matchAll(keywordRe)) {
    const val = parseAmount(m[3], m[4]);
    if (val === null || !plausibleRent(val)) continue;
    candidates.push({ value: val, confidence: m[2] ? 'high' : 'medium', matchedText: m[0].trim() });
  }

  // 5. Bare number, only when rent context exists nearby. Reject phone/zip shapes.
  if (RENT_KEYWORDS.test(text)) {
    // Comma is excluded on both sides too, so a slice of a large grouped
    // number ("2,500,000") can't be mistaken for a standalone rent figure.
    const bareRe = /(?<![\d.$,-])(\d{3,5})(?![\d.,-])/g;
    for (const m of text.matchAll(bareRe)) {
      const idx = m.index ?? 0;
      // Inside a phone number? skip.
      if (phoneRanges.some(([s, e]) => idx >= s && idx < e)) continue;
      // Followed by another digit group (space/dot/dash separated) => phone-like, skip.
      if (/^[\s.\-]\d{3}/.test(text.slice(idx + m[1].length))) continue;
      const val = parseAmount(m[1]);
      if (val === null || !plausibleRent(val)) continue;
      // Skip values in the US-zip band; also implausible as rent.
      if (val > 20000) continue;
      candidates.push({ value: val, confidence: 'low', matchedText: m[1] });
    }
  }

  const rank = { high: 3, medium: 2, low: 1 };
  candidates.sort((a, b) => rank[b.confidence] - rank[a.confidence]);
  const best = candidates[0];

  const rent: FieldConfidence<number> = best
    ? { value: best.value, confidence: best.confidence, matchedText: best.matchedText }
    : { value: null, confidence: 'low' };

  // A period with no rent to attach it to is noise — only keep an inferred
  // default period when we actually found a rent figure.
  if (rent.value === null && rentPeriod.confidence !== 'high') {
    rentPeriod.value = null;
  }

  return { rent, rentPeriod };
}
