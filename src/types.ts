// Shared type contracts used across content scripts, background, popup, and viewer.
// Treat this file as the interface boundary between modules — extend it,
// don't duplicate these shapes locally in other files.

/** A post as captured from Facebook, before parsing. */
export interface RawPost {
  postId: string;
  permalink: string | null;
  authorName: string | null;
  /** Epoch seconds. Null only in DOM-fallback mode when unavailable. */
  createdTime: number | null;
  text: string;
  imageUrls: string[];
  /** Where this post's data came from — affects timestamp trustworthiness. */
  source: 'graphql' | 'dom-fallback';
  /** Facebook page URL/title where the capture saw this post. Useful for audits. */
  sourceUrl?: string;
  sourceTitle?: string;
}

export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface FieldConfidence<T> {
  value: T | null;
  confidence: ConfidenceLevel;
  /** Raw substring the value was extracted from, for debugging/manual review. */
  matchedText?: string;
}

/** Output of the pure regex/heuristic parser. */
export interface ParsedListing {
  rent: FieldConfidence<number>;
  rentPeriod: FieldConfidence<'month' | 'week' | 'day'>;
  bedrooms: FieldConfidence<number>;
  bathrooms: FieldConfidence<number>;
  isStudio: FieldConfidence<boolean>;
  locationText: FieldConfidence<string>;
  availableDate: FieldConfidence<string>;
  contact: FieldConfidence<string>;
  petsAllowed: FieldConfidence<boolean>;
  furnished: FieldConfidence<boolean>;
  /** Whether this post plausibly is an apartment/house available FOR RENT (vs for-sale, roommate-only, furniture, etc). */
  relevance: FieldConfidence<boolean>;
}

export interface GeocodeResult {
  lat: number;
  lon: number;
  displayName: string;
  confidence: ConfidenceLevel;
}

export type ListingStatus = 'new' | 'reviewed' | 'hidden';

/** User-entered corrections. Any non-null field here wins over the parsed value. */
export interface ListingOverrides {
  rent?: number;
  bedrooms?: number;
  bathrooms?: number;
  locationText?: string;
  lat?: number;
  lon?: number;
}

/** The record persisted in Dexie, keyed by postId. */
export interface ListingRecord {
  postId: string;
  permalink: string | null;
  authorName: string | null;
  createdTime: number | null;
  sourceUrl?: string;
  sourceTitle?: string;
  rawText: string;
  imageUrls: string[];
  source: RawPost['source'];
  parsed: ParsedListing;
  geocode: GeocodeResult | null;
  overrides: ListingOverrides;
  status: ListingStatus;
  favorite: boolean;
  capturedAt: number;
  updatedAt: number;
}

export interface RawPostDebugRecord {
  postId: string;
  capturedAt: number;
  source: RawPost['source'];
  createdTime: number | null;
  decision: 'accepted' | 'cutoff' | 'not-rental' | 'ambiguous';
  cutoffTime: number | null;
  post: RawPost;
  textLength: number;
  imageCount: number;
  parserPreview: {
    rent: FieldConfidence<number>;
    locationText: FieldConfidence<string>;
    bedrooms: FieldConfidence<number>;
    bathrooms: FieldConfidence<number>;
    petsAllowed: FieldConfidence<boolean>;
    furnished: FieldConfidence<boolean>;
  };
}

/** A user-set map search center (geolocation, a geocoded landmark, or manual pin drag). */
export interface SearchCenter {
  lat: number;
  lon: number;
  label: string;
}

export interface CaptureSettings {
  /** Epoch seconds; stop once posts older than this are reached. */
  cutoffTime: number;
  maxListings: number | null;
}

export type CaptureStopReason = 'cutoff' | 'cap' | 'feed-end' | 'cancelled' | 'error';

export interface CaptureProgress {
  scanned: number;
  newListings: number;
  oldestSeenTime: number | null;
  done: boolean;
  stopReason?: CaptureStopReason;
  error?: string;
}

/** Runtime messages passed between popup / content script / background. */
export type ExtensionMessage =
  | {
      type: 'start-capture';
      settings: CaptureSettings;
      /** postIds already stored, so the content script can stop scrolling early on a refresh. */
      knownPostIds?: string[];
    }
  | { type: 'cancel-capture' }
  | { type: 'capture-progress'; progress: CaptureProgress }
  | { type: 'raw-post'; post: RawPost }
  | {
      type: 'debug-raw-post';
      post: RawPost;
      decision: RawPostDebugRecord['decision'];
      cutoffTime: number | null;
    }
  | { type: 'get-known-post-ids' }
  | { type: 'delete-saved-data' }
  | { type: 'get-data-counts' }
  | { type: 'get-export-data' }
  | { type: 'get-last-run-summary' }
  | { type: 'regeocode-all' }
  | { type: 'regeocode-progress'; done: number; total: number }
  | { type: 'reclassify-all' }
  | { type: 'reclassify-progress'; done: number; total: number };

export interface LastRunSummary {
  finishedAt: number;
  totalListings: number;
  stopReason: CaptureStopReason;
}
