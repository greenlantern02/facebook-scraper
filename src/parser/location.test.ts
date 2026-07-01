import { describe, it, expect } from 'vitest';
import { extractLocation, NEIGHBORHOOD_KEYWORDS } from './location';
import { FIXTURES } from './fixtures';

describe('extractLocation against fixtures', () => {
  for (const fx of FIXTURES) {
    it(`location: ${fx.name}`, () => {
      expect(extractLocation(fx.text).locationText.value).toEqual(fx.expected.locationText);
    });
  }
});

describe('extractLocation strategy tiers', () => {
  it('street address is high confidence', () => {
    const r = extractLocation('unit at 123 Main St, nice');
    expect(r.locationText.value).toBe('123 Main St');
    expect(r.locationText.confidence).toBe('high');
  });
  it('neighborhood keyword is medium confidence', () => {
    const r = extractLocation('great place downtown');
    expect(r.locationText.value?.toLowerCase()).toBe('downtown');
    expect(r.locationText.confidence).toBe('medium');
  });
  it('near-X is low confidence', () => {
    const r = extractLocation('walking distance to Central Station');
    expect(r.locationText.confidence).toBe('low');
    expect(r.locationText.value).toBeTruthy();
  });
  it('corner cross-street is low confidence', () => {
    const r = extractLocation('right at the corner of 5th and Elm street');
    expect(r.locationText.confidence).toBe('low');
    expect(r.locationText.value).toContain('5th');
  });
  it('returns null when nothing matches', () => {
    expect(extractLocation('lovely bright unit, must see').locationText.value).toBe(null);
  });
  it('keyword list is exported and editable', () => {
    expect(Array.isArray(NEIGHBORHOOD_KEYWORDS)).toBe(true);
    expect(NEIGHBORHOOD_KEYWORDS.length).toBeGreaterThan(0);
  });
});
