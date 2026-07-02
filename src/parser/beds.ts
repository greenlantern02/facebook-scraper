import type { FieldConfidence } from '../types';

export interface BedsResult {
  bedrooms: FieldConfidence<number>;
  bathrooms: FieldConfidence<number>;
  isStudio: FieldConfidence<boolean>;
}

const NUM_WORDS: Record<string, number> = {
  studio: 0,
  estudio: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  uno: 1,
  una: 1,
  un: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
};

function wordToNum(w: string): number | null {
  const lower = w.toLowerCase();
  if (lower in NUM_WORDS) return NUM_WORDS[lower];
  const n = Number.parseInt(lower, 10);
  return Number.isFinite(n) ? n : null;
}

export function extractBeds(text: string): BedsResult {
  let bedrooms: FieldConfidence<number> = { value: null, confidence: 'low' };
  let bathrooms: FieldConfidence<number> = { value: null, confidence: 'low' };
  let isStudio: FieldConfidence<boolean> = { value: null, confidence: 'low' };

  const studioMatch = text.match(/\bstudio\b|\bestudio\b/i);
  if (studioMatch) {
    isStudio = { value: true, confidence: 'high', matchedText: studioMatch[0] };
    bedrooms = { value: 0, confidence: 'high', matchedText: studioMatch[0] };
  }

  // Explicit bedrooms: "2 bedroom", "2 bed", "2br", "2bd", "two bedroom", or Spanish
  // "2 recamaras"/"recámaras", "2 habitaciones", "2 cuartos".
  const bedRe =
    /\b(\d+|one|two|three|four|five|un[oa]?|dos|tres|cuatro|cinco)\s?(?:bed\s?rooms?|bedrooms?|beds?|br|bd|bdr|rec(?:[aá]maras?)?|habitaci[oó]n(?:es)?|cuartos?)\b/i;
  const bedM = text.match(bedRe);
  if (bedM) {
    const n = wordToNum(bedM[1]);
    if (n !== null) {
      const explicit =
        /bed\s?room|bedroom|bed\b|beds\b|rec(?:[aá]maras?)?\b|habitaci[oó]n(?:es)?|cuartos?/i.test(bedM[0]);
      bedrooms = { value: n, confidence: explicit ? 'high' : 'medium', matchedText: bedM[0].trim() };
      if (isStudio.value === null) isStudio = { value: false, confidence: 'medium' };
    }
  }

  // Explicit bathrooms: "2 bath", "1 bathroom", "2ba", or Spanish "2 baños"/"banos".
  const bathRe =
    /\b(\d+(?:\.5)?|one|two|three|four|five|un[oa]?|dos|tres|cuatro|cinco)\s?(?:bath\s?rooms?|bathrooms?|baths?|ba|ba[ñn]os?)\b/i;
  const bathM = text.match(bathRe);
  if (bathM) {
    const raw = bathM[1].toLowerCase();
    const n = /\d/.test(raw) ? Number.parseFloat(raw) : wordToNum(raw);
    if (n !== null && Number.isFinite(n)) {
      const explicit = /bath\s?room|bathroom|bath\b|baths\b|ba[ñn]os?/i.test(bathM[0]);
      bathrooms = { value: n, confidence: explicit ? 'high' : 'medium', matchedText: bathM[0].trim() };
    }
  }

  // Compact shorthand: "2/1", "1bd/1ba", "2b2b", "2b/1b".
  // "2/1" bare = beds/baths, but ambiguous, so medium/low.
  if (bedrooms.value === null || bathrooms.value === null) {
    const compact = text.match(/\b(\d)\s?(?:b(?:d|r|ed)?)?\s?[\/x]\s?(\d)\s?(?:b(?:a|th)?)?\b/i);
    if (compact) {
      const b = Number.parseInt(compact[1], 10);
      const ba = Number.parseInt(compact[2], 10);
      // Sanity: apartment beds/baths are small single digits.
      if (b >= 0 && b <= 8 && ba >= 0 && ba <= 8) {
        const labeled = /b[dr]|ba|bath|bed/i.test(compact[0]);
        const conf = labeled ? 'high' : 'low';
        if (bedrooms.value === null) {
          bedrooms = { value: b, confidence: conf, matchedText: compact[0].trim() };
          if (isStudio.value === null) isStudio = { value: b === 0, confidence: 'low' };
        }
        if (bathrooms.value === null) {
          bathrooms = { value: ba, confidence: conf, matchedText: compact[0].trim() };
        }
      }
    }
  }

  // "2b2b" style (bedbath with no separator).
  if (bedrooms.value === null || bathrooms.value === null) {
    const bb = text.match(/\b(\d)\s?b(?:ed|r)?\s?(\d)\s?b(?:a|ath)?\b/i);
    if (bb) {
      const b = Number.parseInt(bb[1], 10);
      const ba = Number.parseInt(bb[2], 10);
      if (bedrooms.value === null) bedrooms = { value: b, confidence: 'medium', matchedText: bb[0].trim() };
      if (bathrooms.value === null) bathrooms = { value: ba, confidence: 'medium', matchedText: bb[0].trim() };
      if (isStudio.value === null) isStudio = { value: b === 0, confidence: 'low' };
    }
  }

  return { bedrooms, bathrooms, isStudio };
}
