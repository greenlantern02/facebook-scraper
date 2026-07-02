import { describe, it, expect } from 'vitest';
import { classifyRelevance } from './relevance';
import { FIXTURES } from './fixtures';

describe('classifyRelevance against fixtures with an explicit expectation', () => {
  for (const fx of FIXTURES) {
    if (fx.expected.relevance === undefined) continue;
    it(`relevance: ${fx.name}`, () => {
      expect(classifyRelevance(fx.text).value).toBe(fx.expected.relevance);
    });
  }
});

describe('classifyRelevance positive signals', () => {
  it('English "for rent" is relevant', () => {
    const r = classifyRelevance('2 bedroom apartment for rent, $1200/mo.');
    expect(r.value).toBe(true);
  });
  it('Spanish "se renta" is relevant', () => {
    const r = classifyRelevance('Se renta depto, 2 recamaras, $8500 al mes.');
    expect(r.value).toBe(true);
  });
  it('Spanish "en renta" with bed/bath is relevant', () => {
    const r = classifyRelevance('Casa en renta, 3 habitaciones, 2 banos.');
    expect(r.value).toBe(true);
  });
  it('"departamento"/"depto" is relevant', () => {
    expect(classifyRelevance('Depto disponible, renta $9000 mensuales.').value).toBe(true);
  });
});

describe('classifyRelevance negative signals', () => {
  it('"se vende" (sale) is not a rental', () => {
    const r = classifyRelevance('Se vende casa amplia, 3 recamaras, excelente ubicacion.');
    expect(r.value).toBe(false);
  });
  it('English "for sale" is not a rental', () => {
    expect(classifyRelevance('House for sale, 3 bed 2 bath, great location.').value).toBe(false);
  });
  it('furniture sale is not a rental', () => {
    expect(classifyRelevance('Se vende sofa y mesa, poco uso.').value).toBe(false);
  });
  it('lost pet post is not a rental', () => {
    expect(classifyRelevance('Perdido mi perro por la colonia, ayuda porfavor.').value).toBe(false);
  });
  it('job posting is not a rental', () => {
    expect(classifyRelevance('Se solicita empleado para tienda, vacante disponible.').value).toBe(false);
  });
  it('garage sale is not a rental', () => {
    expect(classifyRelevance('Garage sale this Saturday, lots of items.').value).toBe(false);
  });
  it('roommate wanted with no rent price is not a rental', () => {
    expect(classifyRelevance('Looking for a roommate to share my place.').value).toBe(false);
  });
  it('sale keyword alongside strong renta keyword still counts as rental', () => {
    // "se vende" alone would be a negative signal, but a post that clearly
    // also says "se renta" should not be discarded just for mentioning venta.
    const r = classifyRelevance('No se vende, solo se renta. Depto 2 recamaras, $8000 al mes.');
    expect(r.value).toBe(true);
  });
});

describe('classifyRelevance ambiguous cases', () => {
  it('plain greeting is ambiguous, not confidently false', () => {
    const r = classifyRelevance('Hi everyone, does anyone have leads on housing? thanks!');
    expect(r.value).toBe(null);
  });
});

describe('classifyRelevance fuzzy matching (synonyms, typos, accents, word order)', () => {
  it('"alquilo" is a synonym for "renta"', () => {
    expect(classifyRelevance('Alquilo depa amueblado, 2 recamaras, $9000 al mes.').value).toBe(true);
  });
  it('"arriendo" is a synonym for "renta"', () => {
    expect(classifyRelevance('Arriendo casa 3 habitaciones, $12000 mensuales.').value).toBe(true);
  });
  it('tolerates a typo in "departamento"', () => {
    expect(classifyRelevance('Se renta departamiento, 2 recamaras, $8500 al mes.').value).toBe(true);
  });
  it('is accent-insensitive ("jeronimo" vs "Jerónimo" style typing)', () => {
    const r = classifyRelevance('EN RENTA depto en zona San Jeronimo, $10000 mensuales.');
    expect(r.value).toBe(true);
  });
  it('demand post is caught even with a filler word between verb and noun', () => {
    const r = classifyRelevance('Busco urgente un departamento para agosto, presupuesto $15000.');
    expect(r.value).toBe(false);
  });
  it('typo\'d seeking verb ("busco" -> "vusco") still reads as demand, not supply', () => {
    // Deliberately close to "busco" (1-letter swap) to prove typo tolerance
    // doesn't only work in one direction.
    const r = classifyRelevance('Vusco departamento para 2 personas, cerca del centro.');
    expect(r.value).toBe(false);
  });
  it('"venta" (sale) never fuzzy-matches "renta" (rent) despite being 1 edit apart', () => {
    const r = classifyRelevance('Departamento en Venta, Torre Saqqara. Precio de venta: $16,200,000 MXN.');
    expect(r.value).toBe(false);
  });
  it('"compramos tu casa" (cash-buyer ad) is not a rental listing', () => {
    const r = classifyRelevance('🏡 Compramos tu casa.\n✔ Con o sin adeudos.\n✔ En mal estado.\n✔ Infonavit.');
    expect(r.value).toBe(false);
  });
  it('"me urge un depa" is demand, not a listing', () => {
    const r = classifyRelevance('me urge un depa!! 🙏🙏🙏\n-de 2 habitaciones!!\n-presupuesto máximo 14,000');
    expect(r.value).toBe(false);
  });
});
