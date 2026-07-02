import { describe, it, expect } from 'vitest';
import {
  extractLocation,
  extractNeighborhoodFallback,
  extractCapitalizedPhraseCandidates,
  NEIGHBORHOOD_KEYWORDS,
} from './location';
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

describe('extractLocation Spanish / Monterrey', () => {
  it('Spanish street address (prefix first) is high confidence', () => {
    const r = extractLocation('Se renta departamento en Av. Constitución 1500, excelente zona');
    expect(r.locationText.value).toBe('Av. Constitución 1500');
    expect(r.locationText.confidence).toBe('high');
  });
  it('Spanish street address "Calle Hidalgo 234" is high confidence', () => {
    const r = extractLocation('Bonito depa en Calle Hidalgo 234 muy céntrico');
    expect(r.locationText.value).toBe('Calle Hidalgo 234');
    expect(r.locationText.confidence).toBe('high');
  });
  it('intersection "esquina con" combines both streets', () => {
    const r = extractLocation('Ubicado en Av. Garza Sada, esquina con Alfonso Reyes, súper accesible');
    expect(r.locationText.value).toBe('Av. Garza Sada esquina con Alfonso Reyes');
    expect(r.locationText.confidence).toBe('high');
  });
  it('intersection "esq. con" combines both streets', () => {
    const r = extractLocation('Garza Sada esq. con Alfonso Reyes');
    expect(r.locationText.value).toBe('Garza Sada esquina con Alfonso Reyes');
    expect(r.locationText.confidence).toBe('high');
  });
  it('intersection "cruce con" combines both streets', () => {
    const r = extractLocation('Lázaro Cárdenas cruce con Gómez Morín, buena ubicación');
    expect(r.locationText.value).toBe('Lázaro Cárdenas esquina con Gómez Morín');
    expect(r.locationText.confidence).toBe('high');
  });
  it('intersection "entre X y Y" combines both streets', () => {
    const r = extractLocation('Se encuentra entre Garza Sada y Alfonso Reyes, muy céntrico');
    expect(r.locationText.value).toBe('Garza Sada y Alfonso Reyes');
    expect(r.locationText.confidence).toBe('high');
  });
  it('colonia keyword hit is medium confidence', () => {
    const r = extractLocation('Rento casa en la colonia Del Valle, San Pedro');
    expect(r.locationText.value?.toLowerCase()).toContain('del valle');
    expect(r.locationText.confidence).toBe('medium');
  });
  it('"cerca de" near-pattern is low confidence', () => {
    const r = extractLocation('Departamento cerca de Fundadores, muy tranquilo');
    expect(r.locationText.confidence).toBe('low');
    expect(r.locationText.value).toBeTruthy();
  });
  it('building name ("Torre X") outranks a vague pin marker', () => {
    const r = extractLocation(
      'DEPARTAMENTO AMUEBLADO EN RENTA - TORRE LIVO, ZONA TEC\n📍Ubicado en Av. Revolución a:\n\n•5min de Av. Constitución',
    );
    expect(r.locationText.value).toBe('LIVO');
    expect(r.locationText.confidence).toBe('medium');
  });
  it('building name with a multi-word run ("Torre Kyo Constella")', () => {
    const r = extractLocation('Departamento disponible en Torre Kyo Constella en el centro de Monterrey.');
    expect(r.locationText.value).toBe('Kyo Constella');
  });
  it('pin marker whose label line is empty falls through to the next line', () => {
    const r = extractLocation(
      'Departamento en renta.\n\n📍 Excelente ubicación:\n\nAv. Revolución, muy cerca del TEC.',
    );
    expect(r.locationText.value).toBe('Av. Revolución, muy cerca del TEC');
  });
  it('pin marker "Ubicación:" label alone does not become the location', () => {
    const r = extractLocation('Depa en renta.\n📍 Ubicación:\n\nSan Pedro, zona exclusiva.');
    expect(r.locationText.value).not.toBe('Ubicación');
    expect(r.locationText.value).toContain('San Pedro');
  });
});

describe('extractLocation fuzzy matching (typos, accents, singular/plural)', () => {
  it('neighborhood keyword matches without the accent ("san jeronimo")', () => {
    const r = extractLocation('Depa en renta, zona san jeronimo, buen precio.');
    expect(r.locationText.value?.toLowerCase()).toContain('jeronimo');
    expect(r.locationText.confidence).toBe('medium');
  });
  it('neighborhood keyword tolerates a typo ("cumbres" -> "cunbres")', () => {
    const r = extractLocation('Depa en renta en cunbres, buen precio.');
    expect(r.locationText.value?.toLowerCase()).toContain('cunbres');
  });
  it('building keyword matches the singular "Condominio" too', () => {
    const r = extractLocation('Depa en renta en Condominio Alvento, primer piso.');
    expect(r.locationText.value).toBe('Alvento');
  });
});

describe('extractLocation generic, city-agnostic patterns (no hard-coded place names)', () => {
  it('"Colonia X" is recognized for any colonia name, not just seeded ones', () => {
    const r = extractLocation('Depa en renta en Colonia Fomerrey 35, buen precio.');
    expect(r.locationText.value).toBe('Colonia Fomerrey');
  });
  it('abbreviated "Col. X" is recognized the same way', () => {
    const r = extractLocation('Bodega en renta. Col. Montenegro, Santa Catarina.');
    expect(r.locationText.value).toBe('Col. Montenegro');
  });
  it('"sobre <street>" is recognized as a location without a seeded street list', () => {
    const r = extractLocation('Cuarto en renta sobre Eugenio Garza Sada, cerca del Tec.');
    expect(r.locationText.value).toContain('Eugenio Garza Sada');
  });
  it('extractNeighborhoodFallback picks up a "Colonia X" mention for geocoding, not just the seed list', () => {
    const value = extractNeighborhoodFallback(
      'Departamento en Torre Elysium, Colonia Obrera, buen precio.',
    );
    expect(value).toBe('Colonia Obrera');
  });
  it('"a N minutos de X" references a nearby landmark without naming its own neighborhood', () => {
    const r = extractLocation('Loft en renta, a 3 minutos de la clínica 28, todo incluido.');
    expect(r.locationText.value).toContain('clínica 28');
    expect(r.locationText.confidence).toBe('low');
  });
});

describe('extractCapitalizedPhraseCandidates (last-resort geocoding fallback)', () => {
  it('picks up a bare place name with no introducing marker word at all', () => {
    const candidates = extractCapitalizedPhraseCandidates(
      'Penthouse en Renta Las Huastecas\nInformación y citas 866 135 9900',
    );
    expect(candidates).toContain('Las Huastecas');
  });
  it('skips a run made entirely of generic ad-copy words', () => {
    const candidates = extractCapitalizedPhraseCandidates('DEPARTAMENTO AMUEBLADO EN RENTA');
    expect(candidates).not.toContain('DEPARTAMENTO AMUEBLADO');
  });
  it('trims a leading generic word off a run rather than rejecting it entirely', () => {
    const candidates = extractCapitalizedPhraseCandidates('Torre Elysium, zona sur, excelente ubicación.');
    expect(candidates).toContain('Elysium');
  });
  it('caps the number of candidates returned', () => {
    const text = 'Aaa Bbb, Ccc Ddd, Eee Fff, Ggg Hhh, Iii Jjj, Kkk Lll.';
    const candidates = extractCapitalizedPhraseCandidates(text, 4);
    expect(candidates.length).toBeLessThanOrEqual(4);
  });
});
