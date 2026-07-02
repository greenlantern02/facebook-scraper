import type { ConfidenceLevel, GeocodeResult } from './types';
import { db, getCityBias, getGoogleMapsApiKey, DEFAULT_MAP_CENTER, logError } from './db';

const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search';
const MIN_REQUEST_INTERVAL_MS = 1000;

/** Shape of a single Nominatim `/search?format=json` result (only fields we read). */
interface NominatimResult {
  lat: string;
  lon: string;
  display_name: string;
  class?: string;
  type?: string;
  importance?: number;
  address?: {
    house_number?: string;
    road?: string;
    [key: string]: string | undefined;
  };
}

/** Shape of a Nominatim `/reverse?format=json` result (only fields we read). */
interface NominatimReverseResult {
  display_name: string;
  address?: {
    city?: string;
    town?: string;
    village?: string;
    suburb?: string;
    state?: string;
    country?: string;
    [key: string]: string | undefined;
  };
}

/** Cache key: lowercase, trim, collapse internal whitespace runs to a single space. */
export function normalizeQuery(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Classify how precise a Nominatim hit is. Address-level (a house number, or a
 * building/house/amenity/shop feature) is 'high'; street/neighborhood is 'medium';
 * everything coarser or ambiguous (city/region/etc.) is 'low'.
 */
function classifyConfidence(result: NominatimResult): ConfidenceLevel {
  const cls = result.class ?? '';
  const type = result.type ?? '';
  const hasHouseNumber = Boolean(result.address?.house_number);

  const addressLevelClasses = new Set(['building', 'amenity', 'shop', 'office', 'tourism']);
  if (hasHouseNumber || type === 'house' || type === 'building' || addressLevelClasses.has(cls)) {
    return 'high';
  }

  if (cls === 'highway' || type === 'road' || type === 'residential' || type === 'neighbourhood') {
    return 'medium';
  }

  return 'low';
}

// Monterrey metro area bounding box (left, top, right, bottom), used to hard-filter
// out wrong-country/wrong-state matches for ambiguous short queries like "San Pedro"
// or "Mitras" that also exist as place names elsewhere in the world.
const MONTERREY_VIEWBOX = '-100.55,25.90,-100.05,25.50';

/** Perform one real Nominatim request. Not rate-limited or cached on its own. */
async function fetchFromNominatim(query: string): Promise<GeocodeResult | null> {
  const cityBias = await getCityBias();
  const searchText = cityBias ? `${query}, ${cityBias}` : query;

  const url =
    `${NOMINATIM_ENDPOINT}?format=json&addressdetails=1&limit=1&countrycodes=mx` +
    `&viewbox=${MONTERREY_VIEWBOX}&bounded=1&q=` +
    encodeURIComponent(searchText);

  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Nominatim request failed: ${response.status} ${response.statusText}`);
  }

  const results = (await response.json()) as NominatimResult[];
  if (!Array.isArray(results) || results.length === 0) {
    return null;
  }

  const top = results[0];
  const lat = parseFloat(top.lat);
  const lon = parseFloat(top.lon);
  if (Number.isNaN(lat) || Number.isNaN(lon)) {
    return null;
  }

  return {
    lat,
    lon,
    displayName: top.display_name,
    confidence: classifyConfidence(top),
  };
}

/** Shape of a Google Places Text Search result (only fields we read). */
interface GooglePlacesResult {
  geometry?: { location?: { lat?: number; lng?: number } };
  formatted_address?: string;
  name?: string;
}

interface GooglePlacesResponse {
  status: string;
  results?: GooglePlacesResult[];
}

/**
 * Fallback for names Nominatim has no record of — informal building names
 * like "Torre Livo" are common in these posts and almost never in
 * OpenStreetMap, but Google's Places database (built from real business/POI
 * listings) frequently does have them. Only used when the user has supplied
 * their own API key; silently skipped otherwise.
 */
async function fetchFromGooglePlaces(query: string, apiKey: string): Promise<GeocodeResult | null> {
  const [lat, lon] = DEFAULT_MAP_CENTER;
  const cityBias = await getCityBias();
  const searchText = cityBias ? `${query}, ${cityBias}` : query;

  const url =
    `https://maps.googleapis.com/maps/api/place/textsearch/json?region=mx` +
    `&location=${lat},${lon}&radius=25000&query=${encodeURIComponent(searchText)}` +
    `&key=${encodeURIComponent(apiKey)}`;

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Google Places request failed: ${response.status} ${response.statusText}`);
  }

  const data = (await response.json()) as GooglePlacesResponse;
  if (data.status !== 'OK' || !data.results || data.results.length === 0) {
    return null;
  }

  const top = data.results[0];
  const resultLat = top.geometry?.location?.lat;
  const resultLon = top.geometry?.location?.lng;
  if (typeof resultLat !== 'number' || typeof resultLon !== 'number') {
    return null;
  }

  return {
    lat: resultLat,
    lon: resultLon,
    displayName: top.formatted_address ?? top.name ?? query,
    confidence: 'medium',
  };
}

/** Nominatim first (free, no key needed); Google Places as a second opinion for names Nominatim doesn't know, if the user has configured an API key. */
async function fetchGeocodeResult(query: string): Promise<GeocodeResult | null> {
  const nominatim = await fetchFromNominatim(query);
  if (nominatim) return nominatim;

  const apiKey = await getGoogleMapsApiKey();
  if (!apiKey) return null;

  try {
    return await fetchFromGooglePlaces(query, apiKey);
  } catch (err) {
    await logError('geocode', `Google Places fallback failed for "${query}"`, err);
    return null;
  }
}

/**
 * Cache-first geocode of an already-normalized key. On a cache miss the network
 * is hit and the outcome (including `null`) is written back as a negative cache
 * entry so repeat lookups of an unresolvable query stay cheap. `onNetwork` runs
 * immediately before the real request, letting the caller apply throttling only
 * when a network call actually happens.
 */
async function geocodeKey(
  key: string,
  onNetwork: () => Promise<void>,
): Promise<GeocodeResult | null> {
  const cached = await db.geocodeCache.get(key);
  if (cached) {
    return cached.result;
  }

  await onNetwork();
  const result = await fetchGeocodeResult(key);
  await db.geocodeCache.put({
    normalizedQuery: key,
    result,
    fetchedAt: Date.now(),
  });

  return result;
}

let queueTail: Promise<unknown> = Promise.resolve();
let lastNetworkAt = 0;

/**
 * Public entry point. Serializes all calls through a single queue and throttles
 * *network* requests to at most one per second; cache hits skip the throttle and
 * still run in queue order. Returns the geocode, or `null` when the location
 * couldn't be resolved (callers flag `null` / low-confidence for manual review).
 */
export function enqueueGeocode(locationText: string): Promise<GeocodeResult | null> {
  const run = queueTail.then(() =>
    geocodeKey(normalizeQuery(locationText), async () => {
      const wait = lastNetworkAt + MIN_REQUEST_INTERVAL_MS - Date.now();
      if (wait > 0) {
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
      lastNetworkAt = Date.now();
    }),
  );

  // Keep the chain alive even if this call rejects, so one failure doesn't
  // wedge the whole queue.
  queueTail = run.catch(() => undefined);
  return run;
}

/** One real reverse-geocode request, throttled/queued the same as forward lookups. */
async function fetchReverseFromNominatim(
  lat: number,
  lon: number,
): Promise<{ label: string; displayName: string } | null> {
  const url =
    `https://nominatim.openstreetmap.org/reverse?format=json&addressdetails=1` +
    `&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`;

  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) {
    throw new Error(`Nominatim reverse request failed: ${response.status} ${response.statusText}`);
  }

  const result = (await response.json()) as NominatimReverseResult;
  const a = result.address ?? {};
  const label = a.city ?? a.town ?? a.village ?? a.suburb ?? null;
  if (!label) return null;

  return { label, displayName: result.display_name };
}

/**
 * Reverse-geocode a coordinate to a city/town name (e.g. for "use my current
 * location" city-bias detection). Shares the same 1 req/sec queue as
 * `enqueueGeocode` so a burst of calls can't exceed Nominatim's rate limit.
 */
export function reverseGeocode(
  lat: number,
  lon: number,
): Promise<{ label: string; displayName: string } | null> {
  const run = queueTail.then(async () => {
    const wait = lastNetworkAt + MIN_REQUEST_INTERVAL_MS - Date.now();
    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    lastNetworkAt = Date.now();
    return fetchReverseFromNominatim(lat, lon);
  });

  queueTail = run.catch(() => undefined);
  return run;
}
