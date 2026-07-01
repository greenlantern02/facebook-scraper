import type { FieldConfidence } from '../types';

// ---------------------------------------------------------------------------
// SEEDED NEIGHBORHOOD / LANDMARK KEYWORDS
//
// This list is intentionally generic. It is meant to be REPLACED per city when
// the extension is deployed for a specific Facebook group / metro area.
// To seed a real city, swap the array below for that city's neighborhoods,
// districts and landmarks (all lowercase) — nothing else needs to change.
// ---------------------------------------------------------------------------
export const NEIGHBORHOOD_KEYWORDS: string[] = [
  'downtown',
  'uptown',
  'midtown',
  'old town',
  'the heights',
  'north end',
  'south end',
  'west end',
  'east side',
  'west side',
  'university district',
  'the village',
  'riverside',
  'lakeside',
  'the commons',
];

export interface LocationResult {
  locationText: FieldConfidence<string>;
}

const STREET_SUFFIX =
  '(?:st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ln|lane|ct|court|pl|place|way|ter|terrace|cir|circle|hwy|highway|pkwy|parkway)';

/** Trim surrounding whitespace and trailing sentence punctuation from a match. */
function clean(s: string): string {
  return s.replace(/\s+/g, ' ').trim().replace(/[.,;:]+$/, '').trim();
}

export function extractLocation(text: string): LocationResult {
  // (a) Street-address-like: number + street name + suffix. Highest confidence.
  const addressRe = new RegExp(
    `\\b(\\d{1,6}\\s+(?:[NSEW]\\.?\\s+)?(?:[A-Z][a-zA-Z]*\\.?\\s+){1,3}${STREET_SUFFIX}\\b\\.?)`,
    'i',
  );
  const addr = text.match(addressRe);
  if (addr) {
    return { locationText: { value: clean(addr[1]), confidence: 'high', matchedText: addr[1].trim() } };
  }

  // (b) Seeded neighborhood / landmark keyword hit. Medium confidence.
  const lower = text.toLowerCase();
  for (const kw of NEIGHBORHOOD_KEYWORDS) {
    const idx = lower.indexOf(kw);
    if (idx !== -1) {
      const matched = text.slice(idx, idx + kw.length);
      return { locationText: { value: matched.trim(), confidence: 'medium', matchedText: matched.trim() } };
    }
  }

  // (c) "near X" / cross-street patterns. Lowest confidence.
  const cornerRe = /\b(?:corner of|cross streets?(?: of)?|intersection of)\s+([A-Za-z0-9][\w'.\- ]*?\s+(?:and|&|\/|at)\s+[A-Za-z0-9][\w'.\- ]*?)(?=[.,;\n]|$)/i;
  const corner = text.match(cornerRe);
  if (corner) {
    return { locationText: { value: clean(corner[1]), confidence: 'low', matchedText: corner[0].trim() } };
  }

  const nearRe = /\b(?:near|by|off of|off|close to|next to|walking distance to|steps from)\s+([A-Z][\w'.\-]*(?:\s+[A-Z0-9][\w'.\-]*){0,3})/;
  const near = text.match(nearRe);
  if (near) {
    return { locationText: { value: clean(near[1]), confidence: 'low', matchedText: near[0].trim() } };
  }

  return { locationText: { value: null, confidence: 'low' } };
}
