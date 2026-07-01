import { describe, it, expect } from 'vitest';
import { extractRent } from './rent';
import { FIXTURES } from './fixtures';

describe('extractRent against fixtures', () => {
  for (const fx of FIXTURES) {
    it(`rent/period: ${fx.name}`, () => {
      const { rent, rentPeriod } = extractRent(fx.text);
      expect(rent.value).toEqual(fx.expected.rent);
      expect(rentPeriod.value).toEqual(fx.expected.rentPeriod);
    });
  }
});

describe('extractRent format handling', () => {
  it('parses $1,200', () => expect(extractRent('$1,200/mo').rent.value).toBe(1200));
  it('parses $1200', () => expect(extractRent('$1200 a month').rent.value).toBe(1200));
  it('parses 1200/mo', () => expect(extractRent('1200/mo 2 bed').rent.value).toBe(1200));
  it('parses 1200/month', () => expect(extractRent('1200/month').rent.value).toBe(1200));
  it('parses $1.2k', () => expect(extractRent('$1.2k furnished').rent.value).toBe(1200));
  it('parses 1.2k/mo', () => expect(extractRent('1.2k/mo').rent.value).toBe(1200));
  it('range picks lower bound', () => expect(extractRent('$1200-1400').rent.value).toBe(1200));
  it('range with "to" picks lower', () => expect(extractRent('$1200 to $1400').rent.value).toBe(1200));
  it('parses rent: 1200', () => expect(extractRent('rent: 1200, 1 bed').rent.value).toBe(1200));

  it('detects weekly period', () => expect(extractRent('$300/week').rentPeriod.value).toBe('week'));
  it('detects daily period', () => expect(extractRent('$85/day').rentPeriod.value).toBe('day'));
  it('defaults to month when rent present but period unstated', () =>
    expect(extractRent('rent is $1000').rentPeriod.value).toBe('month'));

  it('rejects a phone number as rent', () =>
    expect(extractRent('2 bed for rent, call 555 867 5309').rent.value).toBe(null));
  it('rejects a zip code as rent', () =>
    expect(extractRent('home in 90210, contact for price').rent.value).toBe(null));
  it('gives high confidence when $ present', () =>
    expect(extractRent('$1500/mo').rent.confidence).toBe('high'));
  it('gives low confidence for a bare inferred number', () =>
    expect(extractRent('monthly cost around 1350').rent.confidence).toBe('low'));
});
