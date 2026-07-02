import type { ParsedListing } from '../types';

/**
 * SYNTHETIC apartment-listing posts, invented for testing. None of these are
 * scraped from real Facebook. Each pairs a realistic post body with the field
 * VALUES the parser is expected to produce (confidence is not asserted here).
 *
 * `expected` mirrors the shape of ParsedListing but flattened to just the value
 * of each field. `null` means the field is not present / not extractable.
 */
export interface FixtureExpected {
  rent: number | null;
  rentPeriod: 'month' | 'week' | 'day' | null;
  bedrooms: number | null;
  bathrooms: number | null;
  isStudio: boolean | null;
  locationText: string | null;
  availableDate: string | null;
  contact: string | null;
  petsAllowed: boolean | null;
  furnished: boolean | null;
  /** Optional: only set on fixtures that specifically exercise the relevance filter. */
  relevance?: boolean | null;
}

export interface Fixture {
  name: string;
  text: string;
  expected: FixtureExpected;
}

export type FixtureField = keyof FixtureExpected;

export const FIXTURE_FIELDS: FixtureField[] = [
  'rent',
  'rentPeriod',
  'bedrooms',
  'bathrooms',
  'isStudio',
  'locationText',
  'availableDate',
  'contact',
  'petsAllowed',
  'furnished',
];

/** Pull the flat value for a field out of a full ParsedListing. */
export function actualValue(parsed: ParsedListing, field: FixtureField): unknown {
  return parsed[field].value;
}

export const FIXTURES: Fixture[] = [
  {
    name: 'dollar-comma rent, beds/baths, pets, phone, now',
    text: '$1,200/mo 2 bed 1 bath, available now. Pet friendly! Text me at 555-123-4567. Downtown location.',
    expected: {
      rent: 1200, rentPeriod: 'month', bedrooms: 2, bathrooms: 1, isStudio: false,
      locationText: 'Downtown', availableDate: 'now', contact: '555-123-4567',
      petsAllowed: true, furnished: null,
    },
  },
  {
    name: 'studio, per month, unfurnished, no pets, dm',
    text: 'Studio apartment for rent, $950 per month. Unfurnished. No pets. DM me for info.',
    expected: {
      rent: 950, rentPeriod: 'month', bedrooms: 0, bathrooms: null, isStudio: true,
      locationText: null, availableDate: null, contact: 'DM me',
      petsAllowed: false, furnished: false,
    },
  },
  {
    name: 'k-suffix rent, br shorthand, email',
    text: 'Nice 3br apartment, $1.5k/month. Fully furnished. Contact jane.doe@example.com',
    expected: {
      rent: 1500, rentPeriod: 'month', bedrooms: 3, bathrooms: null, isStudio: false,
      locationText: null, availableDate: null, contact: 'jane.doe@example.com',
      petsAllowed: null, furnished: true,
    },
  },
  {
    name: 'range rent lower bound, 2/1 shorthand',
    text: 'Renting a 2/1 unit, $1200-1400 depending on floor. Available Aug 1.',
    expected: {
      rent: 1200, rentPeriod: 'month', bedrooms: 2, bathrooms: 1, isStudio: false,
      locationText: null, availableDate: 'Aug 1', contact: null,
      petsAllowed: null, furnished: null,
    },
  },
  {
    name: 'range with to and dollar signs',
    text: 'Two bedroom, rent $1,500 to $1,800. Move in September 1st. No pets allowed.',
    expected: {
      rent: 1500, rentPeriod: 'month', bedrooms: 2, bathrooms: null, isStudio: false,
      locationText: null, availableDate: 'September 1st', contact: null,
      petsAllowed: false, furnished: null,
    },
  },
  {
    name: 'street address, weekly rent',
    text: 'Room available at 123 Main St. $300/week, furnished. Pets ok.',
    expected: {
      rent: 300, rentPeriod: 'week', bedrooms: null, bathrooms: null, isStudio: null,
      locationText: '123 Main St', availableDate: null, contact: null,
      petsAllowed: true, furnished: true,
    },
  },
  {
    name: 'no rent mentioned, roommate',
    text: 'Looking for a roommate to share a 4 bedroom 2 bath house near campus. Dogs ok.',
    expected: {
      rent: null, rentPeriod: null, bedrooms: 4, bathrooms: 2, isStudio: false,
      locationText: null, availableDate: null, contact: null,
      petsAllowed: true, furnished: null,
    },
  },
  {
    name: 'rent keyword colon, handle contact',
    text: 'rent: 875. cozy 1 bedroom. hit me up @cool_landlord for a tour.',
    expected: {
      rent: 875, rentPeriod: 'month', bedrooms: 1, bathrooms: null, isStudio: false,
      locationText: null, availableDate: null, contact: '@cool_landlord',
      petsAllowed: null, furnished: null,
    },
  },
  {
    name: '1bd/1ba shorthand, avail now',
    text: 'Charming 1bd/1ba in the Heights. $1099/mo. Available now, furnished.',
    expected: {
      rent: 1099, rentPeriod: 'month', bedrooms: 1, bathrooms: 1, isStudio: false,
      locationText: 'the Heights', availableDate: 'now', contact: null,
      petsAllowed: null, furnished: true,
    },
  },
  {
    name: '2b2b no separator, corner cross street',
    text: '2b2b luxury unit, $2,400 monthly. Corner of 5th and Elm. call me at (212) 555-0198',
    expected: {
      rent: 2400, rentPeriod: 'month', bedrooms: 2, bathrooms: 2, isStudio: false,
      locationText: '5th and Elm', availableDate: null, contact: '(212) 555-0198',
      petsAllowed: null, furnished: null,
    },
  },
  {
    name: 'daily rate, near landmark',
    text: 'Short term rental $85/day near Riverside park. Pets not allowed.',
    expected: {
      rent: 85, rentPeriod: 'day', bedrooms: null, bathrooms: null, isStudio: null,
      locationText: 'Riverside', availableDate: null, contact: null,
      petsAllowed: false, furnished: null,
    },
  },
  {
    name: 'bare number with rent context, avail date numeric',
    text: 'Asking 1350 for a spacious 2 bedroom. Available 8/15. Email owner@rentals.co',
    expected: {
      rent: 1350, rentPeriod: 'month', bedrooms: 2, bathrooms: null, isStudio: false,
      locationText: null, availableDate: '8/15', contact: 'owner@rentals.co',
      petsAllowed: null, furnished: null,
    },
  },
  {
    name: 'studio with rent range, uptown',
    text: 'Uptown studio, $800 to $900. move in asap. no furniture included.',
    expected: {
      rent: 800, rentPeriod: 'month', bedrooms: 0, bathrooms: null, isStudio: true,
      locationText: 'Uptown', availableDate: 'now', contact: null,
      petsAllowed: null, furnished: false,
    },
  },
  {
    name: '3 bedroom 2 bath explicit, midtown, pets ok',
    text: '3 bedroom 2 bath townhouse in Midtown. $2100/month. cats ok. Text 4155550123.',
    expected: {
      rent: 2100, rentPeriod: 'month', bedrooms: 3, bathrooms: 2, isStudio: false,
      locationText: 'Midtown', availableDate: null, contact: '4155550123',
      petsAllowed: true, furnished: null,
    },
  },
  {
    name: 'minimal, just studio word',
    text: 'studio for rent, message me',
    expected: {
      rent: null, rentPeriod: null, bedrooms: 0, bathrooms: null, isStudio: true,
      locationText: null, availableDate: null, contact: 'message me',
      petsAllowed: null, furnished: null,
    },
  },
  {
    name: 'k range, west end, unfurnished',
    text: '2 bed in the West End, $1.2k-1.4k per month, unfurnished, no pets.',
    expected: {
      rent: 1200, rentPeriod: 'month', bedrooms: 2, bathrooms: null, isStudio: false,
      locationText: 'West End', availableDate: null, contact: null,
      petsAllowed: false, furnished: false,
    },
  },
  {
    name: 'address with ave, furnished, pet friendly',
    text: 'Beautiful 1 bedroom at 456 Oak Avenue. $1,050/mo, fully furnished, pet-friendly.',
    expected: {
      rent: 1050, rentPeriod: 'month', bedrooms: 1, bathrooms: null, isStudio: false,
      locationText: '456 Oak Avenue', availableDate: null, contact: null,
      petsAllowed: true, furnished: true,
    },
  },
  {
    name: 'no location, no contact, plain',
    text: 'One bedroom apartment available. Rent is $1000 monthly.',
    expected: {
      rent: 1000, rentPeriod: 'month', bedrooms: 1, bathrooms: null, isStudio: false,
      locationText: null, availableDate: null, contact: null,
      petsAllowed: null, furnished: null,
    },
  },
  {
    name: 'phone with dots, avail month word',
    text: 'Renting 2br 1ba. $1600/mo. Available Sept 1. Call 312.555.7788.',
    expected: {
      rent: 1600, rentPeriod: 'month', bedrooms: 2, bathrooms: 1, isStudio: false,
      locationText: null, availableDate: 'Sept 1', contact: '312.555.7788',
      petsAllowed: null, furnished: null,
    },
  },
  {
    name: 'lakeside neighborhood, weekly',
    text: 'Furnished room by Lakeside. $250 per week. no dogs.',
    expected: {
      rent: 250, rentPeriod: 'week', bedrooms: null, bathrooms: null, isStudio: null,
      locationText: 'Lakeside', availableDate: null, contact: null,
      petsAllowed: false, furnished: true,
    },
  },
  {
    name: 'two bedroom words, off of street',
    text: 'Two bedroom apartment off of Franklin. $1750 a month. Pets welcome.',
    expected: {
      rent: 1750, rentPeriod: 'month', bedrooms: 2, bathrooms: null, isStudio: false,
      locationText: 'Franklin', availableDate: null, contact: null,
      petsAllowed: true, furnished: null,
    },
  },
  {
    name: 'blvd address, 3/2, dm please',
    text: 'Gorgeous 3/2 at 789 Sunset Blvd. $2,950/month. Please DM. Move in 10/1.',
    expected: {
      rent: 2950, rentPeriod: 'month', bedrooms: 3, bathrooms: 2, isStudio: false,
      locationText: '789 Sunset Blvd', availableDate: '10/1', contact: 'Please DM',
      petsAllowed: null, furnished: null,
    },
  },
  {
    name: 'no beds no rent, just contact',
    text: 'Great place available soon in the village. Interested? email me at host@mail.net',
    expected: {
      rent: null, rentPeriod: null, bedrooms: null, bathrooms: null, isStudio: null,
      locationText: 'the village', availableDate: null, contact: 'host@mail.net',
      petsAllowed: null, furnished: null,
    },
  },
  {
    name: 'four bedroom, university district, furnished',
    text: '4 bedroom 3 bath house in the University District. $3,200/mo. furnished. no pets.',
    expected: {
      rent: 3200, rentPeriod: 'month', bedrooms: 4, bathrooms: 3, isStudio: false,
      locationText: 'University District', availableDate: null, contact: null,
      petsAllowed: false, furnished: true,
    },
  },
  {
    name: 'rent with 1.5 bath, avail immediately',
    text: 'Cute 2 bed 1.5 bath. $1425/mo, available immediately, cats okay.',
    expected: {
      rent: 1425, rentPeriod: 'month', bedrooms: 2, bathrooms: 1.5, isStudio: false,
      locationText: null, availableDate: 'now', contact: null,
      petsAllowed: true, furnished: null,
    },
  },
  {
    name: 'plain dollar no period, old town',
    text: 'Renting a 1 bedroom in Old Town for $995. Text me.',
    expected: {
      rent: 995, rentPeriod: 'month', bedrooms: 1, bathrooms: null, isStudio: false,
      locationText: 'Old Town', availableDate: null, contact: 'Text me',
      petsAllowed: null, furnished: null,
    },
  },
  {
    name: 'phone with parens no space',
    text: '2br 2ba condo, $2200 monthly. Call (800)5551212 to schedule.',
    expected: {
      rent: 2200, rentPeriod: 'month', bedrooms: 2, bathrooms: 2, isStudio: false,
      locationText: null, availableDate: null, contact: '(800)5551212',
      petsAllowed: null, furnished: null,
    },
  },
  {
    name: 'south end, range no dollar with mo',
    text: 'South End 3 bedroom, 1800-2000/mo, unfurnished. Dogs ok.',
    expected: {
      rent: 1800, rentPeriod: 'month', bedrooms: 3, bathrooms: null, isStudio: false,
      locationText: 'South End', availableDate: null, contact: null,
      petsAllowed: true, furnished: false,
    },
  },
  {
    name: 'empty-ish greeting',
    text: 'Hi everyone, does anyone have leads on housing? thanks!',
    expected: {
      rent: null, rentPeriod: null, bedrooms: null, bathrooms: null, isStudio: null,
      locationText: null, availableDate: null, contact: null,
      petsAllowed: null, furnished: null,
    },
  },
  {
    name: 'zip code should not be rent',
    text: 'Nice home located in 90210. 3 bedroom 2 bath. Contact for price.',
    expected: {
      rent: null, rentPeriod: null, bedrooms: 3, bathrooms: 2, isStudio: false,
      locationText: null, availableDate: null, contact: null,
      petsAllowed: null, furnished: null,
    },
  },
  {
    name: 'phone should not be rent',
    text: '2 bedroom for rent. Serious inquiries call 555 867 5309.',
    expected: {
      rent: null, rentPeriod: null, bedrooms: 2, bathrooms: null, isStudio: false,
      locationText: null, availableDate: null, contact: '555 867 5309',
      petsAllowed: null, furnished: null,
    },
  },
  {
    name: 'rd address, 2bd, weekly, pet free',
    text: 'Room at 22 Birch Rd. 1 bed available, $220/wk. pet free building.',
    expected: {
      rent: 220, rentPeriod: 'week', bedrooms: 1, bathrooms: null, isStudio: false,
      locationText: '22 Birch Rd', availableDate: null, contact: null,
      petsAllowed: false, furnished: null,
    },
  },
  {
    name: 'north end, move in date word, inbox me',
    text: 'North End 2 bed 2 bath. $1900 per month. Move in Nov 15. inbox me for details.',
    expected: {
      rent: 1900, rentPeriod: 'month', bedrooms: 2, bathrooms: 2, isStudio: false,
      locationText: 'North End', availableDate: 'Nov 15', contact: 'inbox me',
      petsAllowed: null, furnished: null,
    },
  },
  {
    name: 'furnished studio, k rent, riverside',
    text: 'Furnished studio near Riverside, $1.1k/mo. available now. pets ok.',
    expected: {
      rent: 1100, rentPeriod: 'month', bedrooms: 0, bathrooms: null, isStudio: true,
      locationText: 'Riverside', availableDate: 'now', contact: null,
      petsAllowed: true, furnished: true,
    },
  },
  {
    name: 'the commons, 5 bedroom, no contact',
    text: 'Big 5 bedroom 3 bath at The Commons. $4000/month, unfurnished.',
    expected: {
      rent: 4000, rentPeriod: 'month', bedrooms: 5, bathrooms: 3, isStudio: false,
      locationText: 'The Commons', availableDate: null, contact: null,
      petsAllowed: null, furnished: false,
    },
  },
  {
    name: 'east side, 1 bed, avail from date',
    text: 'East Side 1 bedroom, $1250/mo, available from 12/1. Furnished, pet friendly.',
    expected: {
      rent: 1250, rentPeriod: 'month', bedrooms: 1, bathrooms: null, isStudio: false,
      locationText: 'East Side', availableDate: '12/1', contact: null,
      petsAllowed: true, furnished: true,
    },
  },
  // -------------------------------------------------------------------------
  // Spanish (Monterrey, Mexico) fixtures.
  // -------------------------------------------------------------------------
  {
    name: 'es: Av esquina con, disponible ahora, mandar mensaje',
    text: 'Depto en renta, Av. Garza Sada, esquina con Alfonso Reyes. Renta $8,500 al mes. 2 recámaras, 1 baño. Disponible ahora. Mandar mensaje.',
    expected: {
      rent: 8500, rentPeriod: 'month', bedrooms: 2, bathrooms: 1, isStudio: false,
      locationText: 'Av. Garza Sada esquina con Alfonso Reyes', availableDate: 'now', contact: 'Mandar mensaje',
      petsAllowed: null, furnished: null, relevance: true,
    },
  },
  {
    name: 'es: colonia del valle, MXN mensuales, amueblado, mascotas',
    text: 'Se renta departamento en Colonia Del Valle, 3 recámaras 2 baños, $12,000 MXN mensuales. Amueblado. Se aceptan mascotas. Disponible desde 8/15.',
    expected: {
      rent: 12000, rentPeriod: 'month', bedrooms: 3, bathrooms: 2, isStudio: false,
      locationText: 'Colonia Del Valle', availableDate: '8/15', contact: null,
      petsAllowed: true, furnished: true, relevance: true,
    },
  },
  {
    name: 'es: rento casa, pesos x mes, sin amueblar, no mascotas, wasap',
    text: 'Rento casa en Cumbres, 4 habitaciones, 3 baños, $15000 pesos x mes. Sin amueblar. No se aceptan mascotas. Llamar o wasap.',
    expected: {
      rent: 15000, rentPeriod: 'month', bedrooms: 4, bathrooms: 3, isStudio: false,
      locationText: 'Cumbres', availableDate: null, contact: 'wasap',
      petsAllowed: false, furnished: false, relevance: true,
    },
  },
  {
    name: 'es: estudio, /mes, semi amueblado, cerca de',
    text: 'Estudio en renta en San Pedro, $7,500/mes. Semi amueblado. Cerca de Cumbres. Depto pequeño ideal para una persona.',
    expected: {
      rent: 7500, rentPeriod: 'month', bedrooms: 0, bathrooms: null, isStudio: true,
      locationText: 'San Pedro', availableDate: null, contact: null,
      petsAllowed: null, furnished: true, relevance: true,
    },
  },
  {
    name: 'es-negative: furniture sale, not a rental',
    text: 'Se vende sofá y refrigerador, poco uso, buen precio. $3,500. Interesados mandar mensaje.',
    expected: {
      rent: 3500, rentPeriod: 'month', bedrooms: null, bathrooms: null, isStudio: null,
      locationText: null, availableDate: null, contact: 'mandar mensaje',
      petsAllowed: null, furnished: null, relevance: false,
    },
  },
  {
    name: 'es-negative: house for sale, not a rental',
    text: 'Se vende casa en Contry, 3 recámaras, 2 baños, $2,500,000 pesos. Excelente ubicación, contactar al 8112345678.',
    expected: {
      rent: null, rentPeriod: null, bedrooms: 3, bathrooms: 2, isStudio: false,
      locationText: 'Contry', availableDate: null, contact: '8112345678',
      petsAllowed: null, furnished: null, relevance: false,
    },
  },
  {
    name: 'es-negative: busco departamento (demand post, not a listing)',
    text: 'Buenas tardes, busco departamento para 2 personas, cerca del centro.',
    expected: {
      rent: null, rentPeriod: null, bedrooms: null, bathrooms: null, isStudio: null,
      locationText: null, availableDate: null, contact: null,
      petsAllowed: null, furnished: null, relevance: false,
    },
  },
  {
    name: 'es-negative: estoy buscando departamento (demand post, even with a stated budget)',
    text: 'Hola! Estoy buscando departamento/casa en renta para finales de Julio. Presupuesto máximo: $28,000. 2 cuartos, 2 baños.',
    expected: {
      rent: 28000, rentPeriod: 'month', bedrooms: 2, bathrooms: 2, isStudio: false,
      locationText: null, availableDate: null, contact: null,
      petsAllowed: null, furnished: null, relevance: false,
    },
  },
  {
    name: 'es: pin-emoji marks the location explicitly',
    text: '2 recámaras, $18,000 al mes. DEPARTAMENTO AMUEBLADO EN RENTA, ZONA TEC\n📍Ubicado en Av. Revolución a:\n\n•Cerca de hospitales y plazas comerciales.',
    expected: {
      rent: 18000, rentPeriod: 'month', bedrooms: 2, bathrooms: null, isStudio: false,
      locationText: 'Av. Revolución', availableDate: null, contact: null,
      petsAllowed: null, furnished: true, relevance: true,
    },
  },
  {
    // Structure genericized from a real post ("$10,500 mensuales por persona").
    // Per-person figure is reported as-is (10,500), NOT doubled into a total —
    // the post doesn't reliably state the occupant count. The nearby "cada una
    // con baño" refers to rooms and must NOT be read as a per-person price.
    name: 'es: per-person rent "$X mensuales por persona"',
    text: 'Habitación en depto compartido zona Tec. $10,500 mensuales por persona. Disponible 1 de agosto. 3 recámaras, cada una con baño.',
    expected: {
      rent: 10500, rentPeriod: 'month', bedrooms: 3, bathrooms: null, isStudio: false,
      locationText: 'zona Tec', availableDate: null, contact: null,
      petsAllowed: null, furnished: null, relevance: true,
    },
  },
  {
    // Price range: report the LOWER bound as the searchable entry price.
    name: 'es: peso range "$8,000 a $10,000" reports lower bound',
    text: 'Departamento en renta, $8,000 a $10,000 al mes, 2 recámaras 1 baño, col. Del Valle.',
    expected: {
      rent: 8000, rentPeriod: 'month', bedrooms: 2, bathrooms: 1, isStudio: false,
      locationText: 'col. Del Valle', availableDate: null, contact: null,
      petsAllowed: null, furnished: null, relevance: true,
    },
  },
  {
    // Anticipatory (no USD post appeared in the sampled export). The 800 is
    // extracted raw and NOT converted to pesos — a guessed exchange rate would
    // silently corrupt the value.
    name: 'es: USD-denominated rent "$800 USD al mes" (raw, unconverted)',
    text: 'Depto amueblado en renta, $800 USD al mes, 1 recámara 1 baño.',
    expected: {
      rent: 800, rentPeriod: 'month', bedrooms: 1, bathrooms: 1, isStudio: false,
      locationText: null, availableDate: null, contact: null,
      petsAllowed: null, furnished: true, relevance: true,
    },
  },
  {
    // "mil" spelled-out thousands marker ("$8 mil" = 8000), common in MX posts.
    name: 'es: spelled-out thousands "$8 mil al mes"',
    text: 'Cuarto en renta $8 mil al mes, servicios incluidos.',
    expected: {
      rent: 8000, rentPeriod: 'month', bedrooms: null, bathrooms: null, isStudio: null,
      locationText: null, availableDate: null, contact: null,
      petsAllowed: null, furnished: null, relevance: true,
    },
  },
];
