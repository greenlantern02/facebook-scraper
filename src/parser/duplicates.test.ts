import { describe, it, expect } from 'vitest';
import { findDuplicateGroups } from './duplicates';
import type { ListingRecord } from '../types';

// Minimal ListingRecord builder — only the fields findDuplicateGroups reads
// (postId, rawText, overrides, parsed.rent/locationText) matter; the rest are
// filled with inert defaults.
function rec(
  postId: string,
  rawText: string,
  opts: { rent?: number | null; location?: string | null; overrideRent?: number; overrideLocation?: string } = {},
): ListingRecord {
  return {
    postId,
    permalink: null,
    authorName: null,
    createdTime: 0,
    rawText,
    imageUrls: [],
    source: 'graphql',
    parsed: {
      rent: { value: opts.rent ?? null, confidence: 'medium' },
      rentPeriod: { value: 'month', confidence: 'medium' },
      bedrooms: { value: null, confidence: 'low' },
      bathrooms: { value: null, confidence: 'low' },
      isStudio: { value: null, confidence: 'low' },
      locationText: { value: opts.location ?? null, confidence: 'medium' },
      availableDate: { value: null, confidence: 'low' },
      contact: { value: null, confidence: 'low' },
      petsAllowed: { value: null, confidence: 'low' },
      furnished: { value: null, confidence: 'low' },
      relevance: { value: true, confidence: 'high' },
    },
    geocode: null,
    overrides: {
      ...(opts.overrideRent != null ? { rent: opts.overrideRent } : {}),
      ...(opts.overrideLocation != null ? { locationText: opts.overrideLocation } : {}),
    },
    status: 'new',
    favorite: false,
    capturedAt: 0,
    updatedAt: 0,
  };
}

// A realistic background of diverse, unrelated listings. findDuplicateGroups is
// always called over the whole listing set, so the idf weighting only has real
// signal when boilerplate words ("renta", "departamento", "mensuales"...) recur
// across many posts — exactly what this corpus provides. Every scenario runs
// the pair(s) under test alongside this background, mirroring production.
const BACKGROUND: ListingRecord[] = [
  rec('bg1', 'Se renta departamento en Coyoacan, 2 recamaras, cocina integral, muy iluminado. 9500 mensuales. Informes al 5511110001.', { rent: 9500, location: 'Coyoacan' }),
  rec('bg2', 'Rento casa amplia en Tlalpan, 3 recamaras, jardin grande y cochera. 18000 al mes. Contacto 5511110002.', { rent: 18000, location: 'Tlalpan' }),
  rec('bg3', 'Departamento en renta Roma Norte, estudio ideal para una persona, amueblado. 11000 mensuales. Tel 5511110003.', { rent: 11000, location: 'Roma Norte' }),
  rec('bg4', 'Se renta loft en Condesa, un nivel, roof compartido, pet friendly. 14000 al mes. Whatsapp 5511110004.', { rent: 14000, location: 'Condesa' }),
  rec('bg5', 'Casa en renta en Xochimilco, 4 recamaras, patio con arboles frutales. 16000 mensuales. Informes 5511110005.', { rent: 16000, location: 'Xochimilco' }),
  rec('bg6', 'Departamento nuevo en Napoles, 1 recamara, seguridad 24 horas, elevador. 13000 al mes. Llamar 5511110006.', { rent: 13000, location: 'Napoles' }),
  rec('bg7', 'Rento cuarto en Del Valle para estudiante, servicios incluidos, cerca del metro. 6000 mensuales. Tel 5511110007.', { rent: 6000, location: 'Del Valle' }),
  rec('bg8', 'Se renta penthouse en Santa Fe, 3 recamaras, terraza con vista panoramica, gimnasio. 35000 al mes. Contacto 5511110008.', { rent: 35000, location: 'Santa Fe' }),
  rec('bg9', 'Departamento amueblado en Narvarte, 2 recamaras, balcon, acepta mascotas pequeñas. 12000 mensuales. 5511110009.', { rent: 12000, location: 'Narvarte' }),
  rec('bg10', 'Casa en renta en Iztapalapa, 2 recamaras, zona tranquila, cerca de escuelas. 8000 al mes. Informes 5511110010.', { rent: 8000, location: 'Iztapalapa' }),
  rec('bg11', 'Se renta local comercial en Centro, planta baja, buena afluencia peatonal. 22000 mensuales. Tel 5511110011.', { rent: 22000, location: 'Centro' }),
  rec('bg12', 'Rento suite ejecutiva en Polanco, amueblada, servicios incluidos, corta o larga estancia. 20000 al mes. 5511110012.', { rent: 20000, location: 'Polanco' }),
];

function run(extra: ListingRecord[]): string[][] {
  return findDuplicateGroups([...BACKGROUND, ...extra]);
}

/** True if the two postIds land in the same returned group. */
function grouped(groups: string[][], a: string, b: string): boolean {
  return groups.some((g) => g.includes(a) && g.includes(b));
}

// A distinctive base post reused across several tests. Rich in rare tokens
// (street name, phone number, unusual amenities) so idf weighting has signal.
const BASE_TEXT =
  'Se renta hermoso departamento amueblado en la calle Zacamitla numero 45, ' +
  'colonia Ampliacion Tepepan. Cuenta con roof garden privado, cochera techada ' +
  'para dos autos y bodega. Renta 12500 mensuales, informes al 5544239981 con Rodrigo.';

describe('findDuplicateGroups — genuine reposts', () => {
  it('flags an exact-copy repost under a new postId', () => {
    const groups = run([
      rec('A', BASE_TEXT, { rent: 12500, location: 'Ampliacion Tepepan' }),
      rec('B', BASE_TEXT, { rent: 12500, location: 'Ampliacion Tepepan' }),
    ]);
    expect(grouped(groups, 'A', 'B')).toBe(true);
  });

  it('flags a reworded repost (a few words/emoji changed, same rent + building)', () => {
    const reworded =
      '🏡 Se RENTA precioso departamento amueblado en calle Zacamitla 45, ' +
      'colonia Ampliacion Tepepan!! Tiene roof garden privado, cochera techada ' +
      'para dos autos y bodega. Precio 12500 al mes, informes 5544239981 Rodrigo. 🔑';
    const groups = run([
      rec('A', BASE_TEXT, { rent: 12500, location: 'Ampliacion Tepepan' }),
      rec('B', reworded, { rent: 12500, location: 'Ampliacion Tepepan' }),
    ]);
    expect(grouped(groups, 'A', 'B')).toBe(true);
  });

  it('flags a repost that dropped the price slightly (same text + building)', () => {
    const groups = run([
      rec('A', BASE_TEXT, { rent: 12500, location: 'Ampliacion Tepepan' }),
      rec('B', BASE_TEXT.replace('12500', '11900'), { rent: 11900, location: 'Ampliacion Tepepan' }),
    ]);
    expect(grouped(groups, 'A', 'B')).toBe(true);
  });

  it('groups three reposts of the same unit transitively', () => {
    const groups = run([
      rec('A', BASE_TEXT, { rent: 12500, location: 'Ampliacion Tepepan' }),
      rec('B', BASE_TEXT, { rent: 12500, location: 'Ampliacion Tepepan' }),
      rec('C', BASE_TEXT, { rent: 12500, location: 'Ampliacion Tepepan' }),
    ]);
    const abc = groups.find((g) => g.includes('A'));
    expect(abc?.sort()).toEqual(['A', 'B', 'C']);
  });

  it('respects a manual rent override when corroborating (parsed differs, override matches)', () => {
    // Parsed rents differ (one mis-parsed), but the user corrected both to 12500.
    const groups = run([
      rec('A', BASE_TEXT, { rent: 99, overrideRent: 12500, location: 'Ampliacion Tepepan' }),
      rec('B', BASE_TEXT, { rent: 88, overrideRent: 12500, location: 'Ampliacion Tepepan' }),
    ]);
    expect(grouped(groups, 'A', 'B')).toBe(true);
  });
});

describe('findDuplicateGroups — should NOT flag', () => {
  it('does not flag two different units in the same building at the same rent', () => {
    // Same colonia, same price, but genuinely different apartments: different
    // floor, features, contact. Text overlap is only the shared boilerplate.
    const unit1 =
      'Se renta departamento en colonia Ampliacion Tepepan, tercer piso, ' +
      '2 recamaras, balcon con vista al parque, sin estacionamiento. ' +
      '12500 al mes. Informes al 5511122233 con Marta.';
    const unit2 =
      'Se renta departamento en colonia Ampliacion Tepepan, planta baja, ' +
      '1 recamara, patio privado y jardin, incluye estacionamiento. ' +
      '12500 al mes. Informes al 5599988877 con Jorge.';
    const groups = run([
      rec('A', unit1, { rent: 12500, location: 'Ampliacion Tepepan' }),
      rec('B', unit2, { rent: 12500, location: 'Ampliacion Tepepan' }),
    ]);
    expect(grouped(groups, 'A', 'B')).toBe(false);
  });

  it('does not flag two unrelated listings that merely share a rent value', () => {
    const groups = run([
      rec('A', 'Se renta casa en Coyoacan, jardin amplio, 3 recamaras. 12500 mensuales.', {
        rent: 12500,
        location: 'Coyoacan',
      }),
      rec('B', 'Rento loft moderno en Roma Norte, ideal para una persona. 12500 al mes.', {
        rent: 12500,
        location: 'Roma Norte',
      }),
    ]);
    expect(grouped(groups, 'A', 'B')).toBe(false);
  });

  it('does not flag copypasta boilerplate reused for different units at different rents/areas', () => {
    // Same agent, same marketing text template, but different unit, different
    // price, different colonia -> no corroborating signal -> not a duplicate.
    const template =
      'Se renta departamento nuevo, excelente ubicacion, seguridad 24 horas, ' +
      'amenidades de lujo, alberca y gimnasio. No dejes pasar esta oportunidad, ' +
      'agenda tu cita hoy mismo. Aceptamos mascotas pequeñas.';
    const groups = run([
      rec('A', template + ' Colonia Del Valle. 15000 al mes.', { rent: 15000, location: 'Del Valle' }),
      rec('B', template + ' Colonia Narvarte. 9000 al mes.', { rent: 9000, location: 'Narvarte' }),
    ]);
    expect(grouped(groups, 'A', 'B')).toBe(false);
  });

  it('returns no groups for a single listing', () => {
    expect(findDuplicateGroups([rec('A', BASE_TEXT, { rent: 12500 })])).toEqual([]);
  });

  it('returns no groups for an empty input', () => {
    expect(findDuplicateGroups([])).toEqual([]);
  });

  it('does not group any of the diverse background listings with each other', () => {
    const groups = findDuplicateGroups(BACKGROUND);
    expect(groups).toEqual([]);
  });
});

describe('findDuplicateGroups — mixed set', () => {
  it('isolates one duplicate pair among unrelated listings', () => {
    const groups = run([
      rec('DUP1', BASE_TEXT, { rent: 12500, location: 'Ampliacion Tepepan' }),
      rec('DUP2', BASE_TEXT, { rent: 12500, location: 'Ampliacion Tepepan' }),
    ]);
    const dup = groups.find((g) => g.includes('DUP1'));
    expect(dup?.sort()).toEqual(['DUP1', 'DUP2']);
    // No background listing got swept in.
    expect(groups).toHaveLength(1);
  });
});
