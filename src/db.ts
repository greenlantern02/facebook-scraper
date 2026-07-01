import Dexie, { type EntityTable } from 'dexie';
import type { ListingRecord, GeocodeResult, LastRunSummary, SearchCenter } from './types';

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

export const LAST_RUN_SUMMARY_KEY = 'lastRunSummary';
export const CITY_BIAS_KEY = 'cityBias';
export const SEARCH_CENTER_KEY = 'searchCenter';
export const SEARCH_RADIUS_KM_KEY = 'searchRadiusKm';

export class AppDb extends Dexie {
  listings!: EntityTable<ListingRecord, 'postId'>;
  geocodeCache!: EntityTable<GeocodeCacheEntry, 'normalizedQuery'>;
  settings!: EntityTable<SettingEntry, 'key'>;

  constructor() {
    super('fb-apartments-map');
    this.version(1).stores({
      listings: 'postId, createdTime, status, [status+createdTime]',
      geocodeCache: 'normalizedQuery',
      settings: 'key',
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
  return (entry?.value as string | undefined) ?? null;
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
