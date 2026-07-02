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

describe('extractRent Spanish (Monterrey) handling', () => {
  it('parses "renta $8,500"', () =>
    expect(extractRent('Depto en renta $8,500').rent.value).toBe(8500));
  it('parses "se renta en $8,500"', () =>
    expect(extractRent('Se renta en $8,500 zona centro').rent.value).toBe(8500));
  it('parses "$8,500 al mes" and detects month', () => {
    const r = extractRent('$8,500 al mes, 2 recámaras 1 baño');
    expect(r.rent.value).toBe(8500);
    expect(r.rentPeriod.value).toBe('month');
  });
  it('parses "$8,500 mensuales"', () =>
    expect(extractRent('$8,500 mensuales').rent.value).toBe(8500));
  it('parses "$8,500 x mes"', () =>
    expect(extractRent('$8,500 x mes').rent.value).toBe(8500));
  it('parses "$8500/mes"', () =>
    expect(extractRent('$8500/mes amueblado').rent.value).toBe(8500));
  it('parses "8,500 pesos"', () =>
    expect(extractRent('renta 8,500 pesos').rent.value).toBe(8500));
  it('parses "$8,500 MXN"', () =>
    expect(extractRent('$8,500 MXN incluye agua').rent.value).toBe(8500));
  it('parses "$8,500 mn"', () =>
    expect(extractRent('$8,500 mn').rent.value).toBe(8500));
  it('Spanish range "$8,500 a $9,500" picks lower bound', () =>
    expect(extractRent('renta $8,500 a $9,500').rent.value).toBe(8500));
  it('detects weekly period "semanal"', () =>
    expect(extractRent('$2,000 semanal').rentPeriod.value).toBe('week'));
  it('detects daily period "por dia"', () =>
    expect(extractRent('$800 por dia').rentPeriod.value).toBe('day'));
  it('realistic Monterrey post', () => {
    const r = extractRent('Depto en renta, $8,500 al mes, 2 recámaras 1 baño, col. Del Valle');
    expect(r.rent.value).toBe(8500);
    expect(r.rentPeriod.value).toBe('month');
  });
});

describe('extractRent "mil"/"k" thousands notation', () => {
  it('parses "$8 mil" as 8000', () =>
    expect(extractRent('Renta $8 mil, zona centro').rent.value).toBe(8000));
  it('parses "$16 mil mensuales" as 16000', () =>
    expect(extractRent('$16 mil mensuales').rent.value).toBe(16000));
  it('parses "4 mil al mes" as 4000 and detects month', () => {
    const r = extractRent('4 mil al mes, cuarto compartido');
    expect(r.rent.value).toBe(4000);
    expect(r.rentPeriod.value).toBe('month');
  });
});

describe('extractRent range handling (lower bound, full range kept)', () => {
  it('"$8,000 a $10,000" reports lower bound', () =>
    expect(extractRent('renta de $8,000 a $10,000 al mes').rent.value).toBe(8000));
  it('"$8,000 a $10,000" keeps the full range in matchedText', () =>
    expect(extractRent('renta de $8,000 a $10,000 al mes').rent.matchedText).toBe(
      '$8,000 a $10,000',
    ));
  it('dash range "$8,000-10,000" reports lower bound', () =>
    expect(extractRent('$8,000-10,000 mensuales 2 recámaras').rent.value).toBe(8000));
  it('dash range keeps the full range in matchedText', () =>
    expect(extractRent('$8,000-10,000 mensuales').rent.matchedText).toBe('$8,000-10,000'));
});

// USD did NOT appear in the sampled real export — this is anticipatory
// (border-adjacent) coverage. Value is extracted raw, never converted; the
// currency marker survives in matchedText so a human still sees it is USD.
describe('extractRent USD handling (raw value, currency flagged, no conversion)', () => {
  it('"$800 USD" extracts 800 without conversion', () =>
    expect(extractRent('$800 USD al mes').rent.value).toBe(800));
  it('"$800 USD" preserves the USD marker in matchedText', () =>
    expect(extractRent('$800 USD al mes').rent.matchedText).toBe('$800 USD'));
  it('"800 dlls" extracts 800', () =>
    expect(extractRent('800 dlls mensuales').rent.value).toBe(800));
  it('"900 dólares" extracts 900', () =>
    expect(extractRent('renta 900 dólares').rent.value).toBe(900));
  it('"USD 750" (leading marker) extracts 750', () =>
    expect(extractRent('USD 750 monthly').rent.value).toBe(750));
  it('"US$700" extracts 700', () =>
    expect(extractRent('US$700 furnished').rent.value).toBe(700));
});

describe('extractRent per-person / split pricing (figure as-is, flagged)', () => {
  it('"$10,500 mensuales por persona" reports the per-person figure as-is', () =>
    expect(
      extractRent('Disponible 1 de agosto. $10,500 mensuales por persona.').rent.value,
    ).toBe(10500));
  it('keeps "por persona" in matchedText so the figure is not read as a total', () =>
    expect(
      extractRent('$10,500 mensuales por persona').rent.matchedText,
    ).toBe('$10,500 mensuales por persona'));
  it('"cada uno paga $3,500" extracts 3500', () =>
    expect(extractRent('Cuarto en renta, cada uno paga $3,500').rent.value).toBe(3500));
  it('"c/u paga $5,000" extracts 5000', () =>
    expect(extractRent('Depto para 2, c/u paga $5,000 al mes').rent.value).toBe(5000));
  it('"5000 c/u" extracts 5000', () =>
    expect(extractRent('5000 c/u, servicios incluidos').rent.value).toBe(5000));
  it('does not treat "cada una con su baño" as a per-person price', () =>
    expect(
      extractRent('Departamento de 4 habitaciones, cada una con su baño completo').rent.value,
    ).toBe(null));
});
