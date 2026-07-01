import { describe, it, expect } from 'vitest';
import { extractExtras } from './extras';
import { FIXTURES } from './fixtures';

describe('extractExtras against fixtures', () => {
  for (const fx of FIXTURES) {
    it(`extras: ${fx.name}`, () => {
      const r = extractExtras(fx.text);
      expect(r.availableDate.value).toEqual(fx.expected.availableDate);
      expect(r.contact.value).toEqual(fx.expected.contact);
      expect(r.petsAllowed.value).toEqual(fx.expected.petsAllowed);
      expect(r.furnished.value).toEqual(fx.expected.furnished);
    });
  }
});

describe('extractExtras format handling', () => {
  it('available now', () => expect(extractExtras('available now').availableDate.value).toBe('now'));
  it('avail numeric date', () => expect(extractExtras('avail 8/1').availableDate.value).toBe('8/1'));
  it('move in month date', () =>
    expect(extractExtras('move in Sept 1').availableDate.value).toBe('Sept 1'));

  it('email contact', () =>
    expect(extractExtras('reach me at a@b.com').contact.value).toBe('a@b.com'));
  it('phone contact', () =>
    expect(extractExtras('call 123-456-7890').contact.value).toBe('123-456-7890'));
  it('handle contact', () => expect(extractExtras('dm @host_1').contact.value).toBe('@host_1'));
  it('DM me contact', () => expect(extractExtras('DM me please').contact.value).toBe('DM me'));

  it('pets ok => true', () => expect(extractExtras('pets ok').petsAllowed.value).toBe(true));
  it('pet friendly => true', () => expect(extractExtras('pet-friendly').petsAllowed.value).toBe(true));
  it('no pets => false', () => expect(extractExtras('no pets').petsAllowed.value).toBe(false));
  it('pets unknown => null', () => expect(extractExtras('bright unit').petsAllowed.value).toBe(null));

  it('furnished => true', () => expect(extractExtras('fully furnished').furnished.value).toBe(true));
  it('unfurnished => false', () => expect(extractExtras('unfurnished').furnished.value).toBe(false));
  it('furniture unknown => null', () => expect(extractExtras('bright unit').furnished.value).toBe(null));
});
