import Dexie, { type EntityTable } from 'dexie';
import type {
  ListingRecord,
  GeocodeResult,
  LastRunSummary,
  SearchCenter,
  RawPostDebugRecord,
} from './types';

export interface GeocodeCacheEntry {
  /** Normalized (lowercased, trimmed) location string used as the cache key. */
  normalizedQuery: string;
  result: GeocodeResult | null;
  fetchedAt: number;
}

export interface SettingEntry {
  key: string;
  value: unknown;
}

export interface LogEntry {
  id?: number;
  timestamp: number;
  context: string;
  message: string;
  detail?: string;
}

/** Oldest entries beyond this count are trimmed so the log can't grow unbounded. */
const MAX_LOG_ENTRIES = 500;

export const LAST_RUN_SUMMARY_KEY = 'lastRunSummary';
export const CITY_BIAS_KEY = 'cityBias';
export const SEARCH_CENTER_KEY = 'searchCenter';
export const SEARCH_RADIUS_KM_KEY = 'searchRadiusKm';
export const GOOGLE_MAPS_API_KEY_KEY = 'googleMapsApiKey';

/** This extension targets a single Facebook group for Monterrey, Mexico. */
export const DEFAULT_CITY_BIAS = 'Monterrey, Nuevo León, Mexico';
export const DEFAULT_MAP_CENTER: [number, number] = [25.6866, -100.3161];

export class AppDb extends Dexie {
  listings!: EntityTable<ListingRecord, 'postId'>;
  rawPosts!: EntityTable<RawPostDebugRecord, 'postId'>;
  geocodeCache!: EntityTable<GeocodeCacheEntry, 'normalizedQuery'>;
  settings!: EntityTable<SettingEntry, 'key'>;
  logs!: EntityTable<LogEntry, 'id'>;

  constructor() {
    super('fb-apartments-map');
    this.version(1).stores({
      listings: 'postId, createdTime, status, [status+createdTime]',
      geocodeCache: 'normalizedQuery',
      settings: 'key',
    });
    this.version(2).stores({
      listings: 'postId, createdTime, status, [status+createdTime]',
      rawPosts: 'postId, capturedAt, source, createdTime, [source+createdTime]',
      geocodeCache: 'normalizedQuery',
      settings: 'key',
    });
    this.version(3).stores({
      listings: 'postId, createdTime, status, [status+createdTime]',
      rawPosts: 'postId, capturedAt, source, createdTime, [source+createdTime]',
      geocodeCache: 'normalizedQuery',
      settings: 'key',
      logs: '++id, timestamp',
    });
  }
}

export const db = new AppDb();

export async function getLastRunSummary(): Promise<LastRunSummary | null> {
  const entry = await db.settings.get(LAST_RUN_SUMMARY_KEY);
  return (entry?.value as LastRunSummary | undefined) ?? null;
}

export async function setLastRunSummary(summary: LastRunSummary): Promise<void> {
  await db.settings.put({ key: LAST_RUN_SUMMARY_KEY, value: summary });
}

export async function getCityBias(): Promise<string | null> {
  const entry = await db.settings.get(CITY_BIAS_KEY);
  return (entry?.value as string | undefined) ?? DEFAULT_CITY_BIAS;
}

export async function setCityBias(city: string): Promise<void> {
  await db.settings.put({ key: CITY_BIAS_KEY, value: city });
}

export async function getSearchCenter(): Promise<SearchCenter | null> {
  const entry = await db.settings.get(SEARCH_CENTER_KEY);
  return (entry?.value as SearchCenter | undefined) ?? null;
}

export async function setSearchCenter(center: SearchCenter | null): Promise<void> {
  await db.settings.put({ key: SEARCH_CENTER_KEY, value: center });
}

export async function getSearchRadiusKm(): Promise<number | null> {
  const entry = await db.settings.get(SEARCH_RADIUS_KM_KEY);
  return (entry?.value as number | undefined) ?? null;
}

export async function setSearchRadiusKm(radiusKm: number | null): Promise<void> {
  await db.settings.put({ key: SEARCH_RADIUS_KM_KEY, value: radiusKm });
}

/** Optional — enables the Google Places fallback for names Nominatim doesn't know (informal building names). */
export async function getGoogleMapsApiKey(): Promise<string | null> {
  const entry = await db.settings.get(GOOGLE_MAPS_API_KEY_KEY);
  return (entry?.value as string | undefined) || null;
}

export async function setGoogleMapsApiKey(key: string): Promise<void> {
  await db.settings.put({ key: GOOGLE_MAPS_API_KEY_KEY, value: key });
}

/**
 * Persist an error/warning so it survives past the service worker's console
 * (which neither the user nor an external reviewer can reliably read back —
 * MV3 background consoles aren't exported anywhere). Exported alongside
 * listings/raw posts so failures are visible in the same JSON dump instead of
 * requiring a live "inspect service worker" session.
 */
export async function logError(context: string, message: string, detail?: unknown): Promise<void> {
  console.error(`[${context}]`, message, detail);
  await db.logs.add({
    timestamp: Date.now(),
    context,
    message,
    detail: detail === undefined ? undefined : String(detail),
  });
  const count = await db.logs.count();
  if (count > MAX_LOG_ENTRIES) {
    const excess = await db.logs.orderBy('timestamp').limit(count - MAX_LOG_ENTRIES).primaryKeys();
    await db.logs.bulkDelete(excess);
  }
}
