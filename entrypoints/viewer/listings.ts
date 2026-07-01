import type { ListingRecord, ConfidenceLevel, SearchCenter } from '@/src/types';

/** Great-circle distance between two points, in kilometers. */
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Distance from the current search center, or null if there's no center or no position. */
export function distanceFromCenterKm(listing: ListingRecord, center: SearchCenter | null): number | null {
  if (!center) return null;
  const e = getEffective(listing);
  if (e.lat == null || e.lon == null) return null;
  return haversineKm(center.lat, center.lon, e.lat, e.lon);
}

/** A listing merged with its manual overrides — overrides always win. */
export interface EffectiveListing {
  rent: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
  locationText: string | null;
  lat: number | null;
  lon: number | null;
}

export function getEffective(listing: ListingRecord): EffectiveListing {
  const o = listing.overrides;
  return {
    rent: o.rent ?? listing.parsed.rent.value,
    bedrooms: o.bedrooms ?? listing.parsed.bedrooms.value,
    bathrooms: o.bathrooms ?? listing.parsed.bathrooms.value,
    locationText: o.locationText ?? listing.parsed.locationText.value,
    lat: o.lat ?? listing.geocode?.lat ?? null,
    lon: o.lon ?? listing.geocode?.lon ?? null,
  };
}

export function hasPosition(listing: ListingRecord): boolean {
  const e = getEffective(listing);
  return e.lat != null && e.lon != null;
}

/** True if the listing needs manual review (any low-confidence field or bad geocode). */
export function needsReview(listing: ListingRecord): boolean {
  if (listing.geocode === null || listing.geocode.confidence === 'low') return true;
  const p = listing.parsed;
  const fields = [
    p.rent, p.rentPeriod, p.bedrooms, p.bathrooms, p.isStudio,
    p.locationText, p.availableDate, p.contact, p.petsAllowed, p.furnished,
  ];
  return fields.some((f) => f.confidence === 'low' && f.value !== null);
}

export type SortKey = 'newest' | 'cheapest' | 'nearest';

export interface FilterState {
  minRent: number | null;
  maxRent: number | null;
  maxAgeSeconds: number | null;
  customAfterDate: string | null; // yyyy-mm-dd, listings on/after this date
  minBeds: number | null;
  minBaths: number | null;
  keyword: string;
  hideSeen: boolean;
  reviewOnly: boolean;
  favoritesOnly: boolean;
  /** Marketplace-style "search this area": a center + radius. Null = no radius filter. */
  center: SearchCenter | null;
  radiusKm: number | null;
  sort: SortKey;
}

export const defaultFilters: FilterState = {
  minRent: null,
  maxRent: null,
  maxAgeSeconds: null,
  customAfterDate: null,
  minBeds: null,
  minBaths: null,
  keyword: '',
  hideSeen: false,
  reviewOnly: false,
  favoritesOnly: false,
  center: null,
  radiusKm: 5,
  sort: 'newest',
};

export function applyFilters(listings: ListingRecord[], f: FilterState): ListingRecord[] {
  const nowSec = Date.now() / 1000;
  const kw = f.keyword.trim().toLowerCase();
  const customAfterSec = f.customAfterDate
    ? new Date(f.customAfterDate + 'T00:00:00').getTime() / 1000
    : null;

  const out = listings.filter((l) => {
    if (f.hideSeen && l.status === 'hidden') return false;
    if (f.reviewOnly && !needsReview(l)) return false;
    if (f.favoritesOnly && !l.favorite) return false;

    const e = getEffective(l);

    if (f.minRent != null && (e.rent == null || e.rent < f.minRent)) return false;
    if (f.maxRent != null && (e.rent == null || e.rent > f.maxRent)) return false;
    if (f.minBeds != null && (e.bedrooms == null || e.bedrooms < f.minBeds)) return false;
    if (f.minBaths != null && (e.bathrooms == null || e.bathrooms < f.minBaths)) return false;

    if (f.maxAgeSeconds != null) {
      if (l.createdTime == null || l.createdTime < nowSec - f.maxAgeSeconds) return false;
    }
    if (customAfterSec != null) {
      if (l.createdTime == null || l.createdTime < customAfterSec) return false;
    }

    if (kw && !l.rawText.toLowerCase().includes(kw)) return false;

    if (f.center && f.radiusKm != null) {
      const dist = distanceFromCenterKm(l, f.center);
      if (dist == null || dist > f.radiusKm) return false;
    }

    return true;
  });

  out.sort((a, b) => {
    if (f.sort === 'nearest' && f.center) {
      const da = distanceFromCenterKm(a, f.center);
      const db_ = distanceFromCenterKm(b, f.center);
      if (da == null && db_ == null) return 0;
      if (da == null) return 1;
      if (db_ == null) return -1;
      return da - db_;
    }
    if (f.sort === 'cheapest') {
      const ra = getEffective(a).rent;
      const rb = getEffective(b).rent;
      if (ra == null && rb == null) return 0;
      if (ra == null) return 1;
      if (rb == null) return -1;
      return ra - rb;
    }
    // newest first
    return (b.createdTime ?? 0) - (a.createdTime ?? 0);
  });

  return out;
}

export const CONFIDENCE_LABEL: Record<ConfidenceLevel, string> = {
  high: 'High',
  medium: 'Med',
  low: 'Low',
};
