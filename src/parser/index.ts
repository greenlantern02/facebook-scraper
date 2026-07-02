import type { ParsedListing } from '../types';
import { extractRent } from './rent';
import { extractBeds } from './beds';
import { extractLocation } from './location';
import { extractExtras } from './extras';
import { classifyRelevance } from './relevance';

/**
 * Pure, regex/heuristic-only parser. No network, no LLM calls.
 * This is the single public entry point — keep the signature stable so an
 * LLM-backed implementation can be swapped in behind it without touching callers.
 */
export function parse(text: string): ParsedListing {
  const { rent, rentPeriod } = extractRent(text);
  const { bedrooms, bathrooms, isStudio } = extractBeds(text);
  const { locationText } = extractLocation(text);
  const { availableDate, contact, petsAllowed, furnished } = extractExtras(text);
  const relevance = classifyRelevance(text);

  return {
    rent,
    rentPeriod,
    bedrooms,
    bathrooms,
    isStudio,
    locationText,
    availableDate,
    contact,
    petsAllowed,
    furnished,
    relevance,
  };
}

export { extractRent } from './rent';
export { extractBeds } from './beds';
export { extractLocation } from './location';
export { extractExtras } from './extras';
export { classifyRelevance } from './relevance';
