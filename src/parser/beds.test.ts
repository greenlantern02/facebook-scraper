import { describe, it, expect } from 'vitest';
import { extractBeds } from './beds';
import { FIXTURES } from './fixtures';

describe('extractBeds against fixtures', () => {
  for (const fx of FIXTURES) {
    it(`beds/baths/studio: ${fx.name}`, () => {
      const { bedrooms, bathrooms, isStudio } = extractBeds(fx.text);
      expect(bedrooms.value).toEqual(fx.expected.bedrooms);
      expect(bathrooms.value).toEqual(fx.expected.bathrooms);
      expect(isStudio.value).toEqual(fx.expected.isStudio);
    });
  }
});

describe('extractBeds format handling', () => {
  it('2 bed', () => expect(extractBeds('2 bed').bedrooms.value).toBe(2));
  it('2bed', () => expect(extractBeds('2bed apt').bedrooms.value).toBe(2));
  it('2br', () => expect(extractBeds('2br').bedrooms.value).toBe(2));
  it('2 bedroom', () => expect(extractBeds('2 bedroom').bedrooms.value).toBe(2));
  it('3 bedroom 2 bath', () => {
    const r = extractBeds('3 bedroom 2 bath');
    expect(r.bedrooms.value).toBe(3);
    expect(r.bathrooms.value).toBe(2);
  });
  it('1bd/1ba', () => {
    const r = extractBeds('1bd/1ba');
    expect(r.bedrooms.value).toBe(1);
    expect(r.bathrooms.value).toBe(1);
  });
  it('2b2b', () => {
    const r = extractBeds('2b2b');
    expect(r.bedrooms.value).toBe(2);
    expect(r.bathrooms.value).toBe(2);
  });
  it('2/1 shorthand', () => {
    const r = extractBeds('nice 2/1 unit');
    expect(r.bedrooms.value).toBe(2);
    expect(r.bathrooms.value).toBe(1);
  });
  it('studio sets isStudio and 0 beds', () => {
    const r = extractBeds('cozy studio');
    expect(r.isStudio.value).toBe(true);
    expect(r.bedrooms.value).toBe(0);
  });
  it('1.5 bath', () => expect(extractBeds('2 bed 1.5 bath').bathrooms.value).toBe(1.5));

  it('explicit bedroom is high confidence', () =>
    expect(extractBeds('2 bedroom').bedrooms.confidence).toBe('high'));
  it('bare 2/1 is low confidence', () =>
    expect(extractBeds('2/1').bedrooms.confidence).toBe('low'));
});
