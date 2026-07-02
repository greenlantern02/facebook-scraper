import type { FieldConfidence } from '../types';
import { fuzzyFindPhrase, fuzzyWordMatch, normalize, tokenizeWithOffsets, type OffsetToken } from './fuzzy';

// ---------------------------------------------------------------------------
// SEEDED NEIGHBORHOOD / LANDMARK KEYWORDS — a small, deliberately minor,
// LAST-RESORT boost, not the primary way place names get recognized.
//
// A metro area the size of Monterrey (or any real city) has hundreds of
// colonias — hand-listing them here doesn't scale and would always be out of
// date. The actual scalable path is generic, city-agnostic patterns that
// don't require knowing place names in advance: street addresses,
// "Torre/Condominios/Residencial X", "Colonia X" / "Col. X" (see
// `extractColoniaName`), and preposition patterns ("cerca de X", "sobre X").
// Those run first and cover the vast majority of real posts. This list only
// catches the handful of landmark names too well-known to bother writing
// "Colonia" in front of (e.g. "San Pedro", "Cumbres") — extend it sparingly,
// not as a substitute for the generic patterns above.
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
  // Monterrey, Mexico seed examples (not exhaustive):
  'colonia del valle',
  'del valle',
  'san pedro',
  'contry',
  'cumbres',
  'obispado',
  'mitras',
  'san jerónimo',
  'distrito tec',
  'zona tec',
  'centro de monterrey',
];

export interface LocationResult {
  locationText: FieldConfidence<string>;
}

const STREET_SUFFIX =
  '(?:st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ln|lane|ct|court|pl|place|way|ter|terrace|cir|circle|hwy|highway|pkwy|parkway)';

// Spanish street-name prefixes common in Monterrey addresses, e.g.
// "Av. Garza Sada", "Calle Hidalgo", "Blvd. Diaz Ordaz", "Calzada del Valle".
const STREET_PREFIX = '(?:av\\.?|avenida|calle|blvd\\.?|boulevard|calzada|privada|andador)';
// A plausible street-name run: capitalized-ish words, accent-aware. No
// interior periods (those belong to STREET_PREFIX abbreviations only) so a
// sentence-ending "." doesn't get swallowed into the captured name.
const STREET_NAME = "[A-Za-zÀ-ÿ][\\wÀ-ÿ'-]*(?:\\s+[A-Za-zÀ-ÿ][\\wÀ-ÿ'-]*){0,3}";

/** Trim surrounding whitespace and trailing sentence punctuation from a match. */
function clean(s: string): string {
  return s.replace(/\s+/g, ' ').trim().replace(/[.,;:]+$/, '').trim();
}

// Common Spanish connector words that a greedy word-run can pick up as its
// last word or two (e.g. "Kyo Constella en", "AQUA Condominios más"). Strip
// them off the tail rather than trying to model Spanish grammar.
const TRAILING_STOPWORD_RE =
  /\s+(?:a|en|de|del|la|el|los|las|con|y|al|más|atras|atrás|para|por)$/i;

function trimTrailingStopwords(s: string): string {
  let out = s;
  for (let prev = ''; prev !== out; ) {
    prev = out;
    out = out.replace(TRAILING_STOPWORD_RE, '');
  }
  return out.trim();
}

// Named-entity extraction: "<keyword> <Proper Name>". Works for anything
// introduced by a marker word regardless of what the name actually is, so it
// scales to any city without hand-listing place names — "Torre Livo",
// "Condominios Retama", "Colonia Satélite", "Col. Montenegro" are all the
// same shape. Matched via fuzzy word comparison (typo-tolerant on the
// keyword, e.g. "Condominio"/"condominios") and plain word-splitting for the
// name so casing games don't dictate where it ends: capped at 3 words, stops
// at any punctuation boundary, trims trailing connector words.
const BUILDING_KEYWORDS = ['torre', 'condominios', 'condominio', 'residencial', 'fraccionamiento'];
// "Colonia"/"Col." is how any Mexican address names its neighborhood — this
// is the generic, city-agnostic replacement for a hand-maintained list of
// Monterrey colonias (which would need thousands of entries to be complete
// for an 8-million-person metro and would still always be out of date).
const COLONIA_KEYWORDS = ['colonia', 'col'];

/**
 * True if there's sentence/line-breaking punctuation between two token
 * positions — a real name doesn't run through one. A lone "." is allowed
 * right after the keyword itself, since that's just its abbreviation dot
 * ("Col.", "Av."), not a sentence break.
 */
function hasBoundaryPunct(text: string, from: number, to: number, allowAbbreviationDot: boolean): boolean {
  const gap = text.slice(from, to);
  if (allowAbbreviationDot && /^\.\s*$/.test(gap)) return false;
  return /[.,;:()|\n\r]/.test(gap);
}

function extractNamedEntityAfterKeyword(
  text: string,
  keywords: string[],
  includeKeywordInValue: boolean,
): { value: string; matchedText: string } | null {
  const tokens = tokenizeWithOffsets(text);
  for (let i = 0; i < tokens.length; i++) {
    if (!keywords.some((k) => fuzzyWordMatch(tokens[i].text, k))) continue;

    const kept: OffsetToken[] = [];
    let prevEnd = tokens[i].end;
    for (let j = i + 1; j < tokens.length && kept.length < 3; j++) {
      if (hasBoundaryPunct(text, prevEnd, tokens[j].start, j === i + 1)) break;
      if (kept.length > 0 && !/^[A-ZÀ-Þ]/.test(tokens[j].text)) break;
      kept.push(tokens[j]);
      prevEnd = tokens[j].end;
    }
    if (kept.length === 0) continue;

    const name = trimTrailingStopwords(text.slice(kept[0].start, kept[kept.length - 1].end));
    if (name.length >= 3) {
      // Slice the keyword straight from source (not `tokens[i].text`) so an
      // abbreviation dot ("Col.") is preserved instead of stripped.
      const keywordText = text.slice(tokens[i].start, tokens[i].end + (text[tokens[i].end] === '.' ? 1 : 0));
      const matchedText = `${keywordText} ${name}`;
      return { value: includeKeywordInValue ? matchedText : name, matchedText };
    }
  }
  return null;
}

function extractBuildingName(text: string): { value: string; matchedText: string } | null {
  return extractNamedEntityAfterKeyword(text, BUILDING_KEYWORDS, false);
}

// Unlike a building name, "Colonia X" is kept as-is (with the "Colonia" word)
// since that's the standard way Mexican addresses name a neighborhood — more
// specific and geocoder-friendly than the bare name alone.
function extractColoniaName(text: string): { value: string; matchedText: string } | null {
  return extractNamedEntityAfterKeyword(text, COLONIA_KEYWORDS, true);
}

// 📍 pin-emoji marker — the conventional way Facebook rental posts label
// their location. Sometimes it's immediately followed by the real text
// ("📍San Jerónimo, Monterrey"), and sometimes it's just a label
// ("📍 Ubicación:", "📍Ubicado en") with the real content on the next
// non-blank line, or a bare label with nothing else worth keeping. Scanned
// line-by-line (rather than one regex) so a label-only line doesn't win.
const PIN_LABEL_RE = /^\s*(?:excelente\s+)?(?:ubicad[oa]\s+en\s+|ubicaci[oó]n\s*:?\s*)?/i;

function extractPinLocation(text: string): { value: string; matchedText: string } | null {
  const idx = text.indexOf('📍');
  if (idx === -1) return null;
  const lines = text.slice(idx + '📍'.length).split(/\r?\n/).slice(0, 5);
  for (const line of lines) {
    const stripped = line.replace(PIN_LABEL_RE, '').trim();
    if (!stripped) continue;
    const value = trimTrailingStopwords(clean(stripped));
    if (value) {
      return { value, matchedText: `📍${line.trim()}` };
    }
  }
  return null;
}

/**
 * A broader area mention anywhere in the post, independent of whichever
 * candidate wins for *display* in `extractLocation`. Building names like
 * "Torre Livo" are the most specific and useful thing to show a user, but
 * they're rarely in a map database, so geocoding needs a broader,
 * more-likely-to-resolve fallback: a "Colonia X" mention (works for any
 * neighborhood in any city, not just ones we've hard-coded) or, failing
 * that, a hit against the small optional seed list.
 */
export function extractNeighborhoodFallback(text: string): string | null {
  return (
    extractColoniaName(text)?.value ??
    fuzzyFindPhrase(text, NEIGHBORHOOD_KEYWORDS)?.matchedText ??
    null
  );
}

// Words too generic and common in real-estate ad copy to ever BE a place
// name by themselves ("Departamento", "Amueblado", ad-copy filler...). This
// is only used to skip wasting a geocoding request on an obviously-useless
// candidate — it doesn't need to be complete or exact, because correctness
// never depends on this list: a bad candidate that slips through just fails
// to geocode and the caller moves on to the next one. It's a scalability
// safety valve, not a gazetteer.
const GENERIC_AD_WORDS = new Set([
  'departamento', 'depto', 'depa', 'casa', 'renta', 'rento', 'venta', 'vendo',
  'amueblado', 'amueblada', 'equipado', 'equipada', 'disponible', 'recamaras',
  'recamara', 'banos', 'bano', 'excelente', 'ubicacion', 'ubicado', 'precio',
  'mensual', 'mensuales', 'incluye', 'mantenimiento', 'contacto', 'informacion',
  'whatsapp', 'inmediato', 'estrenar', 'nuevo', 'nueva', 'torre', 'condominios',
  'condominio', 'colonia', 'col', 'fraccionamiento', 'residencial', 'cerca',
  'zona', 'centro', 'loft', 'estudio', 'studio', 'totalmente', 'listo', 'lista',
  'super', 'vive', 'ideal', 'hermoso', 'hermosa', 'espectacular', 'privada',
  'requisitos', 'contrato', 'deposito', 'caracteristicas', 'amenidades',
]);

/**
 * Any run of 2-4 consecutive Capitalized Words anywhere in the post,
 * regardless of what precedes them — no marker word ("Colonia", "Torre",
 * "cerca de"...) required. This is the last, broadest geocoding fallback:
 * instead of correctness depending on recognizing the right introducing
 * phrase (which will always miss some real post), each candidate is just
 * handed to the geocoder and either a real map database confirms it's an
 * actual place or the attempt harmlessly fails and the next one is tried.
 * Capped and filtered against `GENERIC_AD_WORDS` purely to avoid wasting
 * requests on obvious ad-copy filler, not to gatekeep correctness.
 */
export function extractCapitalizedPhraseCandidates(text: string, max = 4): string[] {
  const tokens = tokenizeWithOffsets(text);
  const candidates: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    if (!/^[A-ZÀ-Þ]/.test(tokens[i].text)) {
      i++;
      continue;
    }
    const run: OffsetToken[] = [tokens[i]];
    let prevEnd = tokens[i].end;
    let j = i + 1;
    while (j < tokens.length && run.length < 4) {
      if (hasBoundaryPunct(text, prevEnd, tokens[j].start, false)) break;
      if (!/^[A-ZÀ-Þ]/.test(tokens[j].text)) break;
      run.push(tokens[j]);
      prevEnd = tokens[j].end;
      j++;
    }
    // Trim generic ad-copy words off both ends (e.g. "Renta Las Huastecas" ->
    // "Las Huastecas") rather than rejecting the whole run over one filler
    // word next to a real name.
    let start = 0;
    let end = run.length;
    while (start < end && GENERIC_AD_WORDS.has(normalize(run[start].text))) start++;
    while (end > start && GENERIC_AD_WORDS.has(normalize(run[end - 1].text))) end--;

    if (end - start >= 1) {
      const phrase = text.slice(run[start].start, run[end - 1].end);
      if (phrase.length >= 4) {
        candidates.push(phrase);
      }
    }
    i = j > i ? j : i + 1;
  }
  return [...new Set(candidates)].slice(0, max);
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

  // (a2) Spanish street address: "Av. Garza Sada 4500", "Calle Hidalgo 123",
  // or house-number-first "4500 Av. Garza Sada". High confidence.
  const esAddrPrefixFirstRe = new RegExp(
    `\\b(${STREET_PREFIX}\\s+${STREET_NAME}\\s+\\d{1,6})\\b`,
    'i',
  );
  const esAddrPrefixFirst = text.match(esAddrPrefixFirstRe);
  if (esAddrPrefixFirst) {
    return {
      locationText: { value: clean(esAddrPrefixFirst[1]), confidence: 'high', matchedText: esAddrPrefixFirst[1].trim() },
    };
  }
  const esAddrNumberFirstRe = new RegExp(
    `\\b(\\d{1,6}\\s+${STREET_PREFIX}\\s+${STREET_NAME})\\b`,
    'i',
  );
  const esAddrNumberFirst = text.match(esAddrNumberFirstRe);
  if (esAddrNumberFirst) {
    return {
      locationText: { value: clean(esAddrNumberFirst[1]), confidence: 'high', matchedText: esAddrNumberFirst[1].trim() },
    };
  }

  // (a3) Spanish intersection / cross-street patterns. An intersection is a
  // precise, geocodable location even with no house number, so this is high
  // confidence: "Av. Garza Sada, esquina con Alfonso Reyes", "esquina con X",
  // "esq. con X", "esquina X", "cruce con X", "entre X y Y".
  const esqLeadingRe = new RegExp(
    `\\b(${STREET_PREFIX}\\s+${STREET_NAME}|${STREET_NAME})\\s*,?\\s*(?:esquina\\s+con|esq\\.?\\s+con|esquina|cruce\\s+con)\\s+(${STREET_PREFIX}\\s+${STREET_NAME}|${STREET_NAME})`,
    'i',
  );
  const esqLeading = text.match(esqLeadingRe);
  if (esqLeading) {
    const combined = `${clean(esqLeading[1])} esquina con ${clean(esqLeading[2])}`;
    return { locationText: { value: combined, confidence: 'high', matchedText: esqLeading[0].trim() } };
  }

  const esqStandaloneRe = new RegExp(
    `\\b(?:esquina\\s+con|esq\\.?\\s+con|esquina|cruce\\s+con)\\s+(${STREET_PREFIX}\\s+${STREET_NAME}|${STREET_NAME})`,
    'i',
  );
  const esqStandalone = text.match(esqStandaloneRe);
  if (esqStandalone) {
    return {
      locationText: { value: clean(esqStandalone[1]), confidence: 'high', matchedText: esqStandalone[0].trim() },
    };
  }

  const entreRe = new RegExp(
    `\\bentre\\s+(${STREET_PREFIX}\\s+${STREET_NAME}|${STREET_NAME})\\s+y\\s+(${STREET_PREFIX}\\s+${STREET_NAME}|${STREET_NAME})`,
    'i',
  );
  const entre = text.match(entreRe);
  if (entre) {
    const combined = `${clean(entre[1])} y ${clean(entre[2])}`;
    return { locationText: { value: combined, confidence: 'high', matchedText: entre[0].trim() } };
  }

  // (a4) Building/development name ("Torre Livo", "Condominios Retama") —
  // the poster's most specific identifier, so it outranks a generic pin.
  const building = extractBuildingName(text);
  if (building) {
    return { locationText: { value: building.value, confidence: 'medium', matchedText: building.matchedText } };
  }

  // (a4b) "Colonia X" / "Col. X" — how any Mexican address names its
  // neighborhood, regardless of which city or which colonia.
  const colonia = extractColoniaName(text);
  if (colonia) {
    return { locationText: { value: colonia.value, confidence: 'medium', matchedText: colonia.matchedText } };
  }

  // (a5) 📍 pin-emoji marker — the conventional way Facebook rental posts
  // label their location, e.g. "📍San Jerónimo, Monterrey" or
  // "📍Ubicado en Av. Revolución". Medium confidence: explicit poster
  // intent, but often just a street/area name without a house number.
  const pin = extractPinLocation(text);
  if (pin) {
    return { locationText: { value: pin.value, confidence: 'medium', matchedText: pin.matchedText } };
  }

  // (b) Seeded neighborhood / landmark keyword hit — accent/typo tolerant, so
  // "jeronimo", "Jerónimo" and a stray misspelling all still hit. Medium confidence.
  const neighborhood = fuzzyFindPhrase(text, NEIGHBORHOOD_KEYWORDS);
  if (neighborhood) {
    return {
      locationText: { value: neighborhood.matchedText, confidence: 'medium', matchedText: neighborhood.matchedText },
    };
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

  // (c2) Spanish "near/by/along" patterns: "cerca de", "frente a", "junto a",
  // "a un lado de", "sobre" (on/along a street) — these work for naming any
  // area in any city, no seeded place list needed. ("por" is deliberately
  // excluded — it's too common a word in unrelated phrases like "por favor"
  // or "pregunta por Juan" to safely trigger on.)
  const esNearRe =
    /\b(?:cerca\s+de|frente\s+a|junto\s+a|a\s+un\s+lado\s+de|sobre)\s+([A-Za-zÀ-ÿ][\wÀ-ÿ'.\-]*(?:\s+[A-Za-zÀ-ÿ0-9][\wÀ-ÿ'.\-]*){0,3})/i;
  const esNear = text.match(esNearRe);
  if (esNear) {
    return { locationText: { value: clean(esNear[1]), confidence: 'low', matchedText: esNear[0].trim() } };
  }

  // (c3) "a N minutos/min de X" / "a N min caminando de X" — a very common,
  // city-agnostic way Spanish rental posts reference a nearby landmark
  // ("a 3 minutos de la clínica 28") without naming their own neighborhood.
  const distanceRe =
    /\ba\s+\d+\s*(?:min\.?|mins?\.?|minutos?)(?:\s+caminando)?\s+de\s+(?:la\s+|el\s+|los\s+|las\s+)?([A-Za-zÀ-ÿ][\wÀ-ÿ'.\-]*(?:\s+[A-Za-zÀ-ÿ0-9][\wÀ-ÿ'.\-]*){0,3})/i;
  const distance = text.match(distanceRe);
  if (distance) {
    return { locationText: { value: clean(distance[1]), confidence: 'low', matchedText: distance[0].trim() } };
  }

  return { locationText: { value: null, confidence: 'low' } };
}
