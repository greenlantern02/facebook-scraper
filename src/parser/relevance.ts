import type { FieldConfidence } from '../types';
import { fuzzyContainsAny, fuzzyNear } from './fuzzy';

// ---------------------------------------------------------------------------
// Bilingual (English + Spanish/Monterrey) heuristics for whether a post is
// plausibly an apartment/house AVAILABLE FOR RENT — as opposed to for-sale,
// roommate-wanted-only, furniture/services, lost-pet, job postings, etc.
//
// Wording is matched through `fuzzy.ts` rather than literal regex phrases, so
// this tolerates synonyms ("alquilo"/"arriendo" alongside "renta"), typos
// ("departamiento"), accents, and small word-order changes ("busco urgente
// depa" still counts as "busco" near "depa"). Still no network calls, no
// model, no training data — just less literal than a plain regex.
//
// The goal is high precision on clearly-irrelevant posts while erring toward
// `null` (uncertain, keep it) rather than silently dropping real listings.
// ---------------------------------------------------------------------------

const RENT_AMOUNT_RE = /\$\s?\d[\d,]*(?:\.\d+)?\s?k?|\b\d[\d,]{2,}\s?(?:mxn|pesos)\b/i;
const RENT_PERIOD_OR_KEYWORD_RE =
  /\b(?:per\s?month|monthly|\/\s?mo\b|\/\s?month\b|al\s+mes|mensuales?|x\s?mes|\/\s?mes\b|rent|renta|rento)\b/i;

const BEDBATH_RE =
  /\b\d+\s?(?:bed(?:room)?s?|br|bd|bath(?:room)?s?|ba|rec[aá]maras?|habitaciones?|dormitorios?|ba[ñn]os?|cuartos?)\b/i;

// "This is for RENT" signal — Spanish has several regional synonyms for
// "renta" (alquiler/arriendo) that a "renta"-only pattern would miss.
const RENTA_TERMS = [
  'se renta',
  'en renta',
  'rento',
  'renta disponible',
  'for rent',
  'alquiler',
  'alquilo',
  'arriendo',
  'arrienda',
  'arrendar',
];

// Strong "this is a SALE, not a rental" signal. Distinguished from renta
// terms so a post mentioning both sale and rent isn't auto-rejected.
const SALE_TERMS = ['se vende', 'for sale', 'en venta', 'vendo'];

const FURNITURE_ITEMS = ['sofa', 'sofá', 'mueble', 'muebles', 'refrigerador', 'estufa', 'lavadora', 'cama', 'mesa'];

const JOB_TERMS = ['se solicita', 'vacante', 'se busca empleado', 'hiring', 'now hiring', 'job opening'];
const GARAGE_SALE_TERMS = ['venta de garage', 'garage sale', 'yard sale'];
const LAND_SALE_TERMS = ['se vende terreno', 'terreno en venta'];

// Someone asking FOR a place (demand side), not offering one — e.g. "busco
// departamento para 2 personas", "estoy buscando depa en renta", or "me urge
// un depa". Stating a budget or bedroom count while searching doesn't make it
// a listing, so this isn't guarded by hasRentAmountWithContext.
const SEEKING_VERBS = ['busco', 'buscamos', 'buscando', 'necesito', 'requiero', 'solicito', 'urge', 'urgente'];
const SEEKING_NOUNS = ['departamento', 'depa', 'depto', 'casa', 'cuarto', 'habitacion', 'recamara'];

// Sharing an existing place, not a full listing — distinct from SEEKING (which
// is about finding any place at all).
const ROOMMATE_VERBS = ['busco', 'buscamos', 'looking'];
const ROOMMATE_NOUNS = ['roomie', 'roommate', 'compañero', 'companero'];

// Someone offering to BUY (cash-offer / "we buy houses" services), not rent
// out — e.g. "Compramos tu casa", "Compro tu depa con o sin adeudos". A
// distinct intent from SALE_TERMS (which is the owner listing their place).
const BUY_OFFER_VERBS = ['compro', 'compramos'];
const BUY_OFFER_NOUNS = ['casa', 'depa', 'departamento', 'propiedad', 'inmueble'];

// General "this reads like a rental ad" signal.
const POSITIVE_TERMS = [
  ...RENTA_TERMS,
  'apartment',
  'apartamento',
  'depto',
  'departamento',
  'casa en renta',
  'studio',
  'estudio',
];

function hasRentAmountWithContext(text: string): boolean {
  return RENT_AMOUNT_RE.test(text) && RENT_PERIOD_OR_KEYWORD_RE.test(text);
}

/**
 * Classify whether `text` plausibly describes an apartment/house available
 * FOR RENT. Returns `value: true` when it looks like a rental post, `false`
 * when it looks clearly NOT one (sale, roommate-only, furniture, lost pet,
 * job posting, garage sale...), and `null` when ambiguous — callers should
 * treat `null` as "keep, uncertain" rather than dropping the post.
 */
export function classifyRelevance(text: string): FieldConfidence<boolean> {
  // --- Clear negative signals first -----------------------------------
  const rentaStrong = fuzzyContainsAny(text, RENTA_TERMS) !== null;

  const furniture = fuzzyNear(text, ['vende', 'venden'], FURNITURE_ITEMS, 2);
  if (furniture && !rentaStrong) {
    return { value: false, confidence: 'high', matchedText: furniture.matchedText };
  }

  const lostPet = fuzzyNear(text, ['perdido', 'perdida'], ['perro', 'gato', 'mascota'], 2);
  if (lostPet) {
    return { value: false, confidence: 'high', matchedText: lostPet.matchedText };
  }

  const job = fuzzyContainsAny(text, JOB_TERMS);
  if (job && !rentaStrong) {
    return { value: false, confidence: 'high', matchedText: job.matchedText };
  }

  const garageSale = fuzzyContainsAny(text, GARAGE_SALE_TERMS);
  if (garageSale) {
    return { value: false, confidence: 'high', matchedText: garageSale.matchedText };
  }

  const landSale = fuzzyContainsAny(text, LAND_SALE_TERMS);
  if (landSale) {
    return { value: false, confidence: 'high', matchedText: landSale.matchedText };
  }

  const sale = fuzzyContainsAny(text, SALE_TERMS);
  if (sale && !rentaStrong) {
    return { value: false, confidence: 'high', matchedText: sale.matchedText };
  }

  const buyOffer = fuzzyNear(text, BUY_OFFER_VERBS, BUY_OFFER_NOUNS, 2);
  if (buyOffer && !rentaStrong) {
    return { value: false, confidence: 'high', matchedText: buyOffer.matchedText };
  }

  const seeking = fuzzyNear(text, SEEKING_VERBS, SEEKING_NOUNS, 3);
  if (seeking) {
    return { value: false, confidence: 'medium', matchedText: seeking.matchedText };
  }

  const roommateOnly = fuzzyNear(text, ROOMMATE_VERBS, ROOMMATE_NOUNS, 3);
  if (roommateOnly && !hasRentAmountWithContext(text)) {
    return { value: false, confidence: 'medium', matchedText: roommateOnly.matchedText };
  }

  // --- Positive signals --------------------------------------------------
  const positive = fuzzyContainsAny(text, POSITIVE_TERMS);
  if (positive) {
    const confidence = hasRentAmountWithContext(text) || BEDBATH_RE.test(text) ? 'high' : 'medium';
    return { value: true, confidence, matchedText: positive.matchedText };
  }

  if (hasRentAmountWithContext(text) && BEDBATH_RE.test(text)) {
    const m = text.match(RENT_PERIOD_OR_KEYWORD_RE);
    return { value: true, confidence: 'medium', matchedText: m?.[0]?.trim() };
  }

  // --- Ambiguous: not enough signal either way ---------------------------
  return { value: null, confidence: 'low' };
}
