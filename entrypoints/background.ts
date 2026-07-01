// Background service worker: the hub between the popup/viewer UIs and the
// capture engine running inside a facebook.com tab's content script.
//
//   popup / viewer  --runtime.sendMessage-->  [background]  --tabs.sendMessage-->  content script (FB tab)
//   content script  --runtime.sendMessage-->  [background]  --> parse/geocode/store + relay progress
//
// It owns the capture tab's lifecycle, ingests raw posts into Dexie, relays
// progress back to any open UI, and records the last-run summary.

import { parse } from '@/src/parser';
import { enqueueGeocode } from '@/src/geocode';
import {
  db,
  getLastRunSummary,
  setLastRunSummary,
} from '@/src/db';
import type {
  CaptureProgress,
  CaptureSettings,
  ExtensionMessage,
  GeocodeResult,
  LastRunSummary,
  ListingRecord,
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

/**
 * Ingest one captured post: dedupe, parse, geocode, and persist. Geocoding is
 * awaited but internally rate-limited/queued, so this stays serialized-enough
 * without us fanning out unbounded network calls.
 */
async function handleRawPost(post: RawPost): Promise<void> {
  const existing = await db.listings.get(post.postId);
  if (existing) return;

  const parsed = parse(post.text);

  let geocode: GeocodeResult | null = null;
  const location = parsed.locationText.value;
  if (location) {
    try {
      geocode = await enqueueGeocode(location);
    } catch (err) {
      console.error('[background] Geocode failed for', location, err);
    }
  }

  const now = Date.now();
  const record: ListingRecord = {
    postId: post.postId,
    permalink: post.permalink,
    authorName: post.authorName,
    createdTime: post.createdTime,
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
          console.error('[background] get-last-run-summary failed', err);
          return null;
        });

      // Fire-and-forget handlers below; run detached and swallow errors so an
      // unhandled rejection can't tear down the service worker.
      case 'start-capture':
        handleStartCapture(message.settings).catch((err) =>
          console.error('[background] start-capture failed', err),
        );
        return;

      case 'cancel-capture':
        handleCancelCapture().catch((err) =>
          console.error('[background] cancel-capture failed', err),
        );
        return;

      case 'raw-post':
        handleRawPost(message.post).catch((err) =>
          console.error('[background] raw-post ingest failed', err),
        );
        return;

      case 'capture-progress':
        handleProgress(message.progress).catch((err) =>
          console.error('[background] capture-progress handling failed', err),
        );
        return;
    }
  });
});
