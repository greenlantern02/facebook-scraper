// Background service worker: the hub between the popup/viewer UIs and the
// capture engine running inside a facebook.com tab's content script.
//
//   popup / viewer  --runtime.sendMessage-->  [background]  --tabs.sendMessage-->  content script (FB tab)
//   content script  --runtime.sendMessage-->  [background]  --> parse/geocode/store + relay progress
//
// It owns the capture tab's lifecycle, ingests raw posts into Dexie, relays
// progress back to any open UI, and records the last-run summary.

import { parse } from '@/src/parser';
import { extractNeighborhoodFallback, extractCapitalizedPhraseCandidates } from '@/src/parser/location';
import { enqueueGeocode } from '@/src/geocode';
import {
  db,
  getLastRunSummary,
  setLastRunSummary,
  DEFAULT_CITY_BIAS,
  logError,
} from '@/src/db';
import type {
  CaptureProgress,
  CaptureSettings,
  ExtensionMessage,
  GeocodeResult,
  LastRunSummary,
  ListingRecord,
  RawPostDebugRecord,
  RawPost,
} from '@/src/types';

const GROUP_URL_KEY = 'groupUrl';
const FACEBOOK_URL_MATCH = 'https://*.facebook.com/*';

/** The tab a capture is currently running in, so cancel can be routed to it. */
let activeCaptureTabId: number | null = null;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Resolve which facebook.com tab the capture should run in: reuse an already
 * open FB tab, or open the configured group URL. Returns null if there's
 * nothing to act on (no open FB tab and no configured URL).
 */
async function resolveTargetTabId(): Promise<number | null> {
  const entry = await db.settings.get(GROUP_URL_KEY);
  const groupUrl = ((entry?.value as string | undefined) ?? '').trim();

  const fbTabs = await browser.tabs.query({ url: FACEBOOK_URL_MATCH });
  const existing = fbTabs.find((t) => t.id != null);
  if (existing?.id != null) {
    await browser.tabs.update(existing.id, { active: true });
    return existing.id;
  }

  if (!groupUrl) {
    console.warn(
      '[background] No group URL configured and no open facebook.com tab — cannot start capture.',
    );
    return null;
  }

  const created = await browser.tabs.create({ url: groupUrl });
  if (created.id == null) return null;
  await waitForTabComplete(created.id);
  // Facebook is a heavy SPA; give the content script a moment past `complete`
  // to inject and register its message listener before we message it.
  await delay(1500);
  return created.id;
}

/** Resolve once the tab finishes loading, or after a timeout as a fallback. */
function waitForTabComplete(tabId: number, timeoutMs = 20000): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      browser.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      resolve();
    };
    const onUpdated = (
      updatedTabId: number,
      changeInfo: { status?: string },
    ) => {
      if (updatedTabId === tabId && changeInfo.status === 'complete') finish();
    };
    browser.tabs.onUpdated.addListener(onUpdated);
    const timer = setTimeout(finish, timeoutMs);
  });
}

/** Deliver a message to a tab, retrying while the content script boots. */
async function sendToTab(
  tabId: number,
  message: ExtensionMessage,
  retries = 0,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await browser.tabs.sendMessage(tabId, message);
      return;
    } catch (err) {
      if (attempt >= retries) throw err;
      await delay(700);
    }
  }
}

/** Handle a start-capture request from the popup or viewer. */
async function handleStartCapture(settings: CaptureSettings): Promise<void> {
  const tabId = await resolveTargetTabId();
  if (tabId == null) return;

  activeCaptureTabId = tabId;
  const knownPostIds = (await db.listings
    .toCollection()
    .primaryKeys()) as string[];

  await sendToTab(tabId, { type: 'start-capture', settings, knownPostIds }, 6);
}

/** Route a cancel request to the tab where capture is running. */
async function handleCancelCapture(): Promise<void> {
  if (activeCaptureTabId == null) return;
  await sendToTab(activeCaptureTabId, { type: 'cancel-capture' });
}

async function getKnownPostIds(): Promise<string[]> {
  return (await db.listings.toCollection().primaryKeys()) as string[];
}

async function getDataCounts(): Promise<{ listings: number; rawPosts: number }> {
  const [listings, rawPosts] = await Promise.all([
    db.listings.count(),
    db.rawPosts.count(),
  ]);
  return { listings, rawPosts };
}

/** Full dump of everything saved, for automation/audit — local datasets are small enough to not paginate. */
async function getExportData(): Promise<{
  listings: ListingRecord[];
  rawPosts: RawPostDebugRecord[];
}> {
  const [listings, rawPosts] = await Promise.all([db.listings.toArray(), db.rawPosts.toArray()]);
  return { listings, rawPosts };
}

/**
 * Geocoding candidates in priority order, most-specific first: the extracted
 * location, a broader neighborhood mention, any plausible capitalized-phrase
 * name found anywhere in the post (no marker word required — correctness
 * comes from the geocoder confirming it's a real place, not from us
 * recognizing the right introducing word), and finally the city itself,
 * which always resolves so nothing is ever left off the map entirely.
 */
function buildGeocodeCandidates(locationText: string | null, rawText: string): string[] {
  return [
    locationText,
    extractNeighborhoodFallback(rawText),
    ...extractCapitalizedPhraseCandidates(rawText),
    DEFAULT_CITY_BIAS,
  ].filter((c, idx, arr): c is string => c != null && arr.indexOf(c) === idx);
}

/**
 * Re-geocode every saved listing using its already-extracted location text —
 * no re-scraping needed. Clears the geocode cache first so old negative
 * results (cached back when geocoding was worse) don't block a fresh
 * attempt, then re-runs the same candidate cascade `handleRawPost` uses.
 */
async function regeocodeAll(): Promise<void> {
  await db.geocodeCache.clear();
  const listings = await db.listings.toArray();
  const total = listings.length;

  for (let i = 0; i < listings.length; i++) {
    const listing = listings[i];
    const candidates = buildGeocodeCandidates(listing.parsed.locationText.value, listing.rawText);

    let geocode: GeocodeResult | null = null;
    for (const candidate of candidates) {
      try {
        geocode = await enqueueGeocode(candidate);
      } catch (err) {
        await logError('background', `Re-geocode failed for "${candidate}"`, err);
      }
      if (geocode) break;
    }

    await db.listings.update(listing.postId, { geocode, updatedAt: Date.now() });

    browser.runtime
      .sendMessage({ type: 'regeocode-progress', done: i + 1, total } as ExtensionMessage)
      .catch(() => {});
  }
}

/**
 * Re-run relevance classification over every saved listing and delete any that
 * no longer clear the same bar `handleRawPost` enforces for new captures
 * (`relevance.value !== true`). Destructive by design: a listing that now reads
 * as a demand post, sale, etc. is removed from the map. Only touches
 * db.listings — the rawPosts debug/audit table is left intact.
 */
async function reclassifyAll(): Promise<void> {
  const listings = await db.listings.toArray();
  const total = listings.length;

  for (let i = 0; i < listings.length; i++) {
    const listing = listings[i];
    const parsed = parse(listing.rawText);
    if (parsed.relevance.value !== true) {
      await db.listings.delete(listing.postId);
    }

    browser.runtime
      .sendMessage({ type: 'reclassify-progress', done: i + 1, total } as ExtensionMessage)
      .catch(() => {});
  }
}

async function deleteSavedData(): Promise<{ deletedListings: number; deletedRawPosts: number }> {
  const [deletedListings, deletedRawPosts] = await Promise.all([
    db.listings.count(),
    db.rawPosts.count(),
  ]);
  await db.transaction('rw', db.listings, db.rawPosts, async () => {
    await db.listings.clear();
    await db.rawPosts.clear();
  });
  return { deletedListings, deletedRawPosts };
}

/**
 * Store one observed raw post for auditing the scraper/parser against real
 * Facebook data. This runs for accepted posts and cutoff-skipped posts.
 */
async function storeRawPostDebug(
  post: RawPost,
  decision: RawPostDebugRecord['decision'],
  cutoffTime: number | null,
): Promise<ReturnType<typeof parse>> {
  const parsed = parse(post.text);
  const now = Date.now();

  const debugRecord: RawPostDebugRecord = {
    postId: post.postId,
    capturedAt: now,
    source: post.source,
    createdTime: post.createdTime,
    decision,
    cutoffTime,
    post,
    textLength: post.text.length,
    imageCount: post.imageUrls.length,
    parserPreview: {
      rent: parsed.rent,
      locationText: parsed.locationText,
      bedrooms: parsed.bedrooms,
      bathrooms: parsed.bathrooms,
      petsAllowed: parsed.petsAllowed,
      furnished: parsed.furnished,
    },
  };
  await db.rawPosts.put(debugRecord);
  console.log('[background] raw post stored', {
    postId: post.postId,
    decision,
    source: post.source,
    createdTime: post.createdTime,
    textLength: post.text.length,
    imageCount: post.imageUrls.length,
    rent: parsed.rent,
    locationText: parsed.locationText,
    permalink: post.permalink,
    sourceUrl: post.sourceUrl,
  });
  return parsed;
}

async function handleDebugRawPost(
  post: RawPost,
  decision: RawPostDebugRecord['decision'],
  cutoffTime: number | null,
): Promise<void> {
  await storeRawPostDebug(post, decision, cutoffTime);
}

/**
 * Ingest one captured post: dedupe, parse, geocode, and persist. Geocoding is
 * awaited but internally rate-limited/queued, so this stays serialized-enough
 * without us fanning out unbounded network calls.
 */
async function handleRawPost(post: RawPost): Promise<void> {
  // Parse once up front so we know whether this looks like an actual rental
  // post before deciding what debug decision to record it under.
  const preview = parse(post.text);
  const decision: RawPostDebugRecord['decision'] =
    preview.relevance.value === true ? 'accepted' : preview.relevance.value === false ? 'not-rental' : 'ambiguous';
  const parsed = await storeRawPostDebug(post, decision, null);

  // Require actual positive evidence of being a rental listing (an explicit
  // "renta"/"amueblado"/"departamento"-type word, or a price plus bed/bath
  // counts) before showing it as a pin. Anything short of that — explicitly
  // rejected (for-sale, demand posts, cash-buyer offers...) or merely
  // ambiguous (a caption with no rental signal at all) — stays out of the map
  // but is still kept in the rawPosts debug table for auditing.
  if (parsed.relevance.value !== true) return;

  const now = Date.now();

  const existing = await db.listings.get(post.postId);
  if (existing) return;

  const candidates = buildGeocodeCandidates(parsed.locationText.value, post.text);

  let geocode: GeocodeResult | null = null;
  for (const candidate of candidates) {
    try {
      geocode = await enqueueGeocode(candidate);
    } catch (err) {
      await logError('background', `Geocode failed for "${candidate}"`, err);
    }
    if (geocode) break;
  }

  const record: ListingRecord = {
    postId: post.postId,
    permalink: post.permalink,
    authorName: post.authorName,
    createdTime: post.createdTime,
    sourceUrl: post.sourceUrl,
    sourceTitle: post.sourceTitle,
    rawText: post.text,
    imageUrls: post.imageUrls,
    source: post.source,
    parsed,
    geocode,
    overrides: {},
    status: 'new',
    favorite: false,
    capturedAt: now,
    updatedAt: now,
  };

  await db.listings.put(record);
}

/**
 * Relay progress to any open popup/viewer, and on the terminal update record
 * the last-run summary. The relay reaches other extension contexts but not this
 * service worker's own listener, so it can't loop.
 */
async function handleProgress(progress: CaptureProgress): Promise<void> {
  browser.runtime
    .sendMessage({ type: 'capture-progress', progress } as ExtensionMessage)
    .catch(() => {
      // No popup/viewer listening — harmless.
    });

  if (progress.done) {
    const summary: LastRunSummary = {
      finishedAt: Date.now(),
      totalListings: await db.listings.count(),
      stopReason: progress.stopReason ?? 'error',
    };
    await setLastRunSummary(summary);
    activeCaptureTabId = null;
  }
}

export default defineBackground(() => {
  browser.runtime.onMessage.addListener((message: ExtensionMessage) => {
    switch (message.type) {
      // Request/response: return the Promise so the reply is the summary itself.
      case 'get-last-run-summary':
        return getLastRunSummary().catch((err) => {
          logError('background', 'get-last-run-summary failed', err);
          return null;
        });

      case 'get-known-post-ids':
        return getKnownPostIds().catch((err) => {
          logError('background', 'get-known-post-ids failed', err);
          return [];
        });

      case 'get-data-counts':
        return getDataCounts().catch((err) => {
          logError('background', 'get-data-counts failed', err);
          return { listings: 0, rawPosts: 0 };
        });

      case 'delete-saved-data':
        return deleteSavedData().catch((err) => {
          logError('background', 'delete-saved-data failed', err);
          return { deletedListings: 0, deletedRawPosts: 0 };
        });

      case 'get-export-data':
        return getExportData().catch((err) => {
          logError('background', 'get-export-data failed', err);
          return { listings: [], rawPosts: [] };
        });

      // Fire-and-forget handlers below; run detached and swallow errors so an
      // unhandled rejection can't tear down the service worker.
      case 'start-capture':
        handleStartCapture(message.settings).catch((err) =>
          logError('background', 'start-capture failed', err),
        );
        return;

      case 'cancel-capture':
        handleCancelCapture().catch((err) =>
          logError('background', 'cancel-capture failed', err),
        );
        return;

      case 'raw-post':
        handleRawPost(message.post).catch((err) =>
          logError('background', 'raw-post ingest failed', err),
        );
        return;

      case 'debug-raw-post':
        handleDebugRawPost(message.post, message.decision, message.cutoffTime).catch((err) =>
          logError('background', 'debug-raw-post ingest failed', err),
        );
        return;

      case 'capture-progress':
        handleProgress(message.progress).catch((err) =>
          logError('background', 'capture-progress handling failed', err),
        );
        return;

      case 'regeocode-all':
        regeocodeAll().catch((err) => logError('background', 'regeocode-all failed', err));
        return;

      case 'reclassify-all':
        reclassifyAll().catch((err) => logError('background', 'reclassify-all failed', err));
        return;
    }
  });
});
