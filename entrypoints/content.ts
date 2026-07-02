// Isolated-world content script: the capture engine's brain.
// - Receives GraphQL payloads observed by inject-main.content.ts (MAIN world).
// - Walks those payloads for story nodes and maps them to RawPost.
// - Falls back to scraping role="article" DOM nodes when GraphQL yields nothing.
// - Drives the feed via human-paced auto-scroll and forwards results to the
//   background service worker as ExtensionMessages.

import type {
  RawPost,
  CaptureSettings,
  CaptureProgress,
  CaptureStopReason,
  ExtensionMessage,
} from '@/src/types';

const POST_MESSAGE_SOURCE = 'fb-apartments-map';
const AUTOMATION_SOURCE = 'fb-apartments-map-automation';

// Tuning knobs.
const SCROLL_MIN_DELAY_MS = 400;
const SCROLL_MAX_DELAY_MS = 1200;
const FEED_END_SCROLL_LIMIT = 5; // consecutive no-progress scrolls => feed end
const DOM_FALLBACK_DELAY_MS = 2500; // enable DOM fallback if no GraphQL posts by now

function log(...args: unknown[]): void {
  console.log('[fbam]', ...args);
}

type EnvelopeMessage = {
  source: typeof POST_MESSAGE_SOURCE;
  type: 'graphql-payload';
  payload: unknown;
};

type AutomationCommand =
  | 'ping'
  | 'start-capture'
  | 'cancel-capture'
  | 'get-status'
  | 'get-counts'
  | 'delete-saved'
  | 'export-data';

type AutomationRequest = {
  source: typeof AUTOMATION_SOURCE;
  requestId?: string;
  command: AutomationCommand;
  settings?: CaptureSettings;
};

interface CaptureState {
  active: boolean;
  cancelled: boolean;
  settings: CaptureSettings;
  seenPostIds: Set<string>; // forwarded this run
  knownPostIds: Set<string>; // already stored by background (incremental)
  oldestSeenTime: number | null;
  scanned: number; // distinct posts observed this run
  newListings: number; // posts forwarded this run
  graphqlPostCount: number;
  duplicatePostCount: number;
  domFallbackEnabled: boolean;
  domObserver: MutationObserver | null;
}

let state: CaptureState | null = null;
let captureStartedAt = 0;

// --------------------------------------------------------------------------
// GraphQL payload handling
// --------------------------------------------------------------------------

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window) return;
  const data = event.data as Partial<EnvelopeMessage> | null;
  if (!data || data.source !== POST_MESSAGE_SOURCE || data.type !== 'graphql-payload') {
    return;
  }
  if (!state || !state.active) return;
  try {
    handleGraphqlPayload(data.payload);
  } catch {
    // A malformed payload must never break the capture loop.
  }
});

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window) return;
  const data = event.data as Partial<AutomationRequest> | null;
  if (!data || data.source !== AUTOMATION_SOURCE || !data.command) return;
  void handleAutomationRequest(data as AutomationRequest);
});

function automationRespond(
  requestId: string | undefined,
  ok: boolean,
  payload: Record<string, unknown>,
): void {
  window.postMessage(
    {
      source: AUTOMATION_SOURCE,
      type: 'response',
      requestId,
      ok,
      ...payload,
    },
    '*',
  );
}

function automationEvent(type: string, payload: Record<string, unknown>): void {
  window.postMessage({ source: AUTOMATION_SOURCE, type, ...payload }, '*');
}

async function handleAutomationRequest(request: AutomationRequest): Promise<void> {
  try {
    switch (request.command) {
      case 'ping':
        automationRespond(request.requestId, true, {
          result: { ready: true, active: state?.active ?? false, url: location.href },
        });
        return;

      case 'get-status':
        automationRespond(request.requestId, true, {
          result: { active: state?.active ?? false, progress: buildProgress(false) },
        });
        return;

      case 'get-counts': {
        const result = await runtimeRequest<{ listings: number; rawPosts: number }>({
          type: 'get-data-counts',
        });
        automationRespond(request.requestId, true, { result });
        return;
      }

      case 'delete-saved': {
        const result = await runtimeRequest<{
          deletedListings: number;
          deletedRawPosts: number;
        }>({ type: 'delete-saved-data' });
        automationRespond(request.requestId, true, { result });
        return;
      }

      case 'export-data': {
        const result = await runtimeRequest<unknown>({ type: 'get-export-data' });
        automationRespond(request.requestId, true, { result });
        return;
      }

      case 'cancel-capture':
        cancelCapture();
        automationRespond(request.requestId, true, { result: { cancelled: true } });
        return;

      case 'start-capture': {
        if (!request.settings) {
          throw new Error('start-capture requires settings');
        }
        const knownPostIds = await runtimeRequest<string[]>({ type: 'get-known-post-ids' });
        startCapture(request.settings, knownPostIds);
        automationRespond(request.requestId, true, {
          result: { started: true, knownPostIds: knownPostIds.length },
        });
        return;
      }
    }
  } catch (err) {
    automationRespond(request.requestId, false, {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function handleGraphqlPayload(payload: unknown): void {
  const nodes = collectStoryNodes(payload);
  if (nodes.length > 0) log(`graphql payload -> ${nodes.length} story node(s)`);
  for (const node of nodes) {
    const post = mapNodeToRawPost(node);
    if (post) ingestPost(post, 'graphql');
    else log('story node matched but could not be mapped to a post (no id found)');
  }
}

// Recursively find objects that look like feed-story nodes: they carry a
// creation_time (epoch seconds) plus some post text and an id-ish field.
function collectStoryNodes(root: unknown): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  const seen = new Set<unknown>();
  const stack: unknown[] = [root];
  while (stack.length) {
    const current = stack.pop();
    if (Array.isArray(current)) {
      for (const item of current) {
        if ((isPlainObject(item) || Array.isArray(item)) && !seen.has(item)) {
          seen.add(item);
          stack.push(item);
        }
      }
      continue;
    }
    if (!isPlainObject(current)) continue;

    if (looksLikeStoryNode(current)) found.push(current);

    for (const key of Object.keys(current)) {
      const child = current[key];
      if ((isPlainObject(child) || Array.isArray(child)) && !seen.has(child)) {
        seen.add(child);
        stack.push(child);
      }
    }
  }
  return found;
}

function looksLikeStoryNode(node: Record<string, unknown>): boolean {
  const hasCreationTime =
    typeof node.creation_time === 'number' && node.creation_time > 1_000_000_000;
  if (!hasCreationTime) return false;
  const hasId =
    typeof node.post_id === 'string' ||
    typeof node.legacy_story_hideable_id === 'string' ||
    typeof node.id === 'string';
  if (!hasId) return false;
  // Require some text-bearing shape so we skip bare metadata nodes.
  const hasText =
    isPlainObject(node.message) ||
    typeof node.message === 'string' ||
    isPlainObject(node.story) ||
    'comet_sections' in node;
  return hasText;
}

function mapNodeToRawPost(node: Record<string, unknown>): RawPost | null {
  const postId = extractPostId(node);
  if (!postId) return null;

  const createdTime =
    typeof node.creation_time === 'number' ? Math.floor(node.creation_time) : null;

  const text = extractMessageText(node) ?? '';
  const authorName = extractActorName(node);
  const permalink = extractPermalink(node);
  const imageUrls = extractImageUrls(node);

  return {
    postId,
    permalink,
    authorName,
    createdTime,
    text,
    imageUrls,
    source: 'graphql',
    sourceUrl: location.href,
    sourceTitle: document.title,
  };
}

function extractPostId(node: Record<string, unknown>): string | null {
  if (typeof node.post_id === 'string') return node.post_id;
  if (typeof node.legacy_story_hideable_id === 'string') {
    return node.legacy_story_hideable_id;
  }
  const nestedPostId = deepFindString(node, (key, value) => key === 'post_id' && !!value);
  if (nestedPostId) return nestedPostId;
  if (typeof node.id === 'string') return node.id;
  return null;
}

// Keys that lead into some OTHER story/entity's content (comments, replies,
// related/recommended posts, ads) rather than deeper into this post's own
// body — a message.text found past one of these is very likely to belong to
// something other than the post being scraped, so the search doesn't follow
// them.
const OTHER_ENTITY_KEY_RE =
  /^(comments?|replies|reaction|reactors|related|recommend|reference_feed_units|sponsored|ad_|feedback)/i;

function extractMessageText(node: Record<string, unknown>): string | null {
  if (typeof node.message === 'string') return node.message;
  if (isPlainObject(node.message) && typeof node.message.text === 'string') {
    return node.message.text;
  }
  // Breadth-first search for a `message: { text }` (or bare `text`) field,
  // preferring matches closer to the root over deeply-nested ones — a
  // shallow match is far more likely to be this story's own content than
  // something buried inside a comments/related-posts subtree.
  const queue: unknown[] = [node];
  const seen = new Set<unknown>();
  let bestText: string | null = null;
  while (queue.length) {
    const current = queue.shift();
    if (Array.isArray(current)) {
      for (const item of current) {
        if ((isPlainObject(item) || Array.isArray(item)) && !seen.has(item)) {
          seen.add(item);
          queue.push(item);
        }
      }
      continue;
    }
    if (!isPlainObject(current)) continue;
    const msg = current.message;
    if (isPlainObject(msg) && typeof msg.text === 'string' && msg.text.length) {
      return msg.text;
    }
    if (typeof current.text === 'string' && current.text.length && bestText === null) {
      bestText = current.text;
    }
    for (const key of Object.keys(current)) {
      if (OTHER_ENTITY_KEY_RE.test(key)) continue;
      const child = current[key];
      if ((isPlainObject(child) || Array.isArray(child)) && !seen.has(child)) {
        seen.add(child);
        queue.push(child);
      }
    }
  }
  return bestText;
}

function extractActorName(node: Record<string, unknown>): string | null {
  const name = deepFind(node, (key, value) => {
    if (key !== 'actors') return undefined;
    if (Array.isArray(value) && isPlainObject(value[0]) && typeof value[0].name === 'string') {
      return value[0].name;
    }
    return undefined;
  });
  if (name) return name;
  // Fallback: an `actor: { name }` object.
  const single = deepFind(node, (key, value) => {
    if (key !== 'actor') return undefined;
    if (isPlainObject(value) && typeof value.name === 'string') return value.name;
    return undefined;
  });
  return single ?? null;
}

function extractPermalink(node: Record<string, unknown>): string | null {
  const url = deepFindString(node, (key, value) => {
    if (typeof value !== 'string') return false;
    if (key !== 'url' && key !== 'wwwURL' && key !== 'permalink_url') return false;
    return /facebook\.com/.test(value);
  });
  return url ?? null;
}

// Keys under which FB nests the author/actor's avatar rather than a post
// photo — the profile picture object has the exact same {uri, width, height}
// shape as a real attachment image, so it has to be excluded by context, not
// by shape alone.
const AVATAR_KEY_RE = /profile_pic|profilepic|avatar|^icon$/i;

/** Small square image = near-certainly an avatar/icon, not a listing photo. */
function looksLikeAvatar(width: number, height: number): boolean {
  return width === height && width <= 200;
}

// Image objects on FB carry uri + numeric width/height. Collect those, but
// skip anything nested under an avatar-ish key (and any small square image,
// as a fallback for when the key name doesn't match) so the author's profile
// picture never ends up in a listing's photos.
function extractImageUrls(node: Record<string, unknown>): string[] {
  const urls = new Set<string>();
  const stack: { value: unknown; underAvatarKey: boolean }[] = [{ value: node, underAvatarKey: false }];
  const seen = new Set<unknown>();
  while (stack.length) {
    const { value: current, underAvatarKey } = stack.pop()!;
    if (Array.isArray(current)) {
      for (const item of current) {
        if ((isPlainObject(item) || Array.isArray(item)) && !seen.has(item)) {
          seen.add(item);
          stack.push({ value: item, underAvatarKey });
        }
      }
      continue;
    }
    if (!isPlainObject(current)) continue;
    if (
      !underAvatarKey &&
      typeof current.uri === 'string' &&
      typeof current.width === 'number' &&
      typeof current.height === 'number' &&
      /^https?:\/\//.test(current.uri) &&
      !looksLikeAvatar(current.width, current.height)
    ) {
      urls.add(current.uri);
    }
    for (const key of Object.keys(current)) {
      const child = current[key];
      if ((isPlainObject(child) || Array.isArray(child)) && !seen.has(child)) {
        seen.add(child);
        stack.push({ value: child, underAvatarKey: underAvatarKey || AVATAR_KEY_RE.test(key) });
      }
    }
  }
  return [...urls];
}

function deepFindString(
  root: Record<string, unknown>,
  predicate: (key: string, value: unknown) => boolean,
): string | null {
  return deepFind(root, (key, value) =>
    predicate(key, value) && typeof value === 'string' ? value : undefined,
  );
}

function deepFind(
  root: unknown,
  visit: (key: string, value: unknown) => string | undefined,
): string | null {
  const stack: unknown[] = [root];
  const seen = new Set<unknown>();
  while (stack.length) {
    const current = stack.pop();
    if (Array.isArray(current)) {
      for (const item of current) {
        if ((isPlainObject(item) || Array.isArray(item)) && !seen.has(item)) {
          seen.add(item);
          stack.push(item);
        }
      }
      continue;
    }
    if (!isPlainObject(current)) continue;
    for (const key of Object.keys(current)) {
      const value = current[key];
      const hit = visit(key, value);
      if (hit !== undefined) return hit;
      if ((isPlainObject(value) || Array.isArray(value)) && !seen.has(value)) {
        seen.add(value);
        stack.push(value);
      }
    }
  }
  return null;
}

// --------------------------------------------------------------------------
// Shared ingest / dedupe
// --------------------------------------------------------------------------

function ingestPost(post: RawPost, kind: 'graphql' | 'dom-fallback'): void {
  if (!state || !state.active) return;
  if (kind === 'graphql') state.graphqlPostCount += 1;

  if (post.createdTime !== null) {
    if (state.oldestSeenTime === null || post.createdTime < state.oldestSeenTime) {
      state.oldestSeenTime = post.createdTime;
    }
  }

  if (state.seenPostIds.has(post.postId)) {
    state.duplicatePostCount += 1;
    return;
  }
  state.seenPostIds.add(post.postId);
  state.scanned += 1;

  const summary = {
    postId: post.postId,
    kind,
    createdTime: post.createdTime ?? 'unknown',
    createdAt:
      post.createdTime === null ? null : new Date(post.createdTime * 1000).toISOString(),
    textLength: post.text.length,
    imageCount: post.imageUrls.length,
    permalink: post.permalink,
    sourceUrl: post.sourceUrl,
    textPreview: post.text.replace(/\s+/g, ' ').slice(0, 220),
    imageUrls: post.imageUrls.slice(0, 5),
  };

  // Skip posts older than the cutoff (still counted above so the scroll loop
  // notices the feed has gone past the window). DOM-fallback posts with an
  // unknown timestamp are always forwarded.
  if (post.createdTime !== null && post.createdTime < state.settings.cutoffTime) {
    log('raw post observed but skipped by cutoff', {
      ...summary,
      cutoffTime: state.settings.cutoffTime,
      cutoffAt: new Date(state.settings.cutoffTime * 1000).toISOString(),
    });
    void sendMessage({
      type: 'debug-raw-post',
      post,
      decision: 'cutoff',
      cutoffTime: state.settings.cutoffTime,
    });
    emitProgress(false);
    return;
  }

  state.newListings += 1;
  log('raw post captured', summary);
  void sendMessage({ type: 'raw-post', post });
  emitProgress(false);
  updateOverlay();
}

// --------------------------------------------------------------------------
// DOM fallback
// --------------------------------------------------------------------------

function enableDomFallback(): void {
  if (!state || state.domFallbackEnabled) return;
  state.domFallbackEnabled = true;

  const existing = document.querySelectorAll('[role="article"]');
  log(`enabling DOM fallback (${existing.length} article(s) already on screen)`);
  existing.forEach((el) => {
    scrapeArticle(el as HTMLElement);
  });

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      mutation.addedNodes.forEach((node) => {
        if (!(node instanceof HTMLElement)) return;
        if (node.matches('[role="article"]')) scrapeArticle(node);
        node.querySelectorAll?.('[role="article"]').forEach((el) => {
          scrapeArticle(el as HTMLElement);
        });
      });
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  state.domObserver = observer;
}

function scrapeArticle(article: HTMLElement): void {
  if (!state || !state.active) return;
  const text = (article.innerText || '').trim();
  if (!text) return;

  const permalink = extractArticlePermalink(article);
  const postId = permalink ? postIdFromPermalink(permalink) : null;
  const resolvedId = postId ?? `dom-${hashString(text)}`;

  const authorName = extractArticleAuthor(article);
  const createdTime = extractArticleTime(article);
  const imageUrls = extractArticleImages(article);

  ingestPost(
    {
      postId: resolvedId,
      permalink,
      authorName,
      createdTime,
      text,
      imageUrls,
      source: 'dom-fallback',
      sourceUrl: location.href,
      sourceTitle: document.title,
    },
    'dom-fallback',
  );
}

function extractArticlePermalink(article: HTMLElement): string | null {
  const anchors = article.querySelectorAll<HTMLAnchorElement>('a[href]');
  for (const a of anchors) {
    const href = a.href;
    if (/\/posts\/|\/permalink\/|story_fbid=|\/groups\/.+\/(posts|permalink)\//.test(href)) {
      return href.split('?')[0];
    }
  }
  return null;
}

function postIdFromPermalink(permalink: string): string | null {
  const patterns = [
    /story_fbid=(\d+)/,
    /\/posts\/(\d+)/,
    /\/permalink\/(\d+)/,
  ];
  for (const re of patterns) {
    const m = permalink.match(re);
    if (m && m[1]) return m[1];
  }
  const pfbid = permalink.match(/pfbid[\w]+/);
  return pfbid ? pfbid[0] : null;
}

function extractArticleAuthor(article: HTMLElement): string | null {
  const el = article.querySelector('h2, h3, strong');
  const name = el?.textContent?.trim();
  return name && name.length ? name : null;
}

function extractArticleImages(article: HTMLElement): string[] {
  const urls = new Set<string>();
  article.querySelectorAll<HTMLImageElement>('img[src]').forEach((img) => {
    const src = img.src;
    if (/fbcdn|scontent/.test(src) && (img.naturalWidth > 100 || img.width > 100)) {
      urls.add(src);
    }
  });
  return [...urls];
}

// Approximate createdTime from relative-time text like "2 h", "3 hrs",
// "Yesterday". Returns null when it cannot be resolved — age-filtering then
// degrades for that post (documented tradeoff of DOM-fallback mode).
function extractArticleTime(article: HTMLElement): number | null {
  const candidates: string[] = [];
  article.querySelectorAll('[aria-label]').forEach((el) => {
    const label = el.getAttribute('aria-label');
    if (label) candidates.push(label);
  });
  candidates.push(article.innerText || '');
  for (const c of candidates) {
    const t = parseRelativeTime(c);
    if (t !== null) return t;
  }
  return null;
}

function parseRelativeTime(text: string): number | null {
  const nowSec = Math.floor(Date.now() / 1000);
  if (/just now/i.test(text)) return nowSec;
  if (/yesterday/i.test(text)) return nowSec - 86_400;
  const m = text.match(
    /(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|y|yr|yrs|year|years)\b/i,
  );
  if (!m) return null;
  const amount = parseInt(m[1], 10);
  const unit = m[2].toLowerCase();
  const perUnit: Record<string, number> = {
    s: 1, sec: 1, secs: 1, second: 1, seconds: 1,
    m: 60, min: 60, mins: 60, minute: 60, minutes: 60,
    h: 3600, hr: 3600, hrs: 3600, hour: 3600, hours: 3600,
    d: 86_400, day: 86_400, days: 86_400,
    w: 604_800, wk: 604_800, wks: 604_800, week: 604_800, weeks: 604_800,
    y: 31_536_000, yr: 31_536_000, yrs: 31_536_000, year: 31_536_000, years: 31_536_000,
  };
  const seconds = perUnit[unit];
  if (!seconds) return null;
  return nowSec - amount * seconds;
}

function hashString(input: string): string {
  let hash = 5381;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 33) ^ input.charCodeAt(i);
  }
  return (hash >>> 0).toString(36);
}

// --------------------------------------------------------------------------
// Auto-scroll controller + stop conditions
// --------------------------------------------------------------------------

function randomDelay(): number {
  return SCROLL_MIN_DELAY_MS + Math.random() * (SCROLL_MAX_DELAY_MS - SCROLL_MIN_DELAY_MS);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function currentStopReason(): CaptureStopReason | null {
  if (!state) return 'error';
  if (state.cancelled) return 'cancelled';
  if (state.settings.maxListings !== null && state.newListings >= state.settings.maxListings) {
    return 'cap';
  }
  if (state.oldestSeenTime !== null && state.oldestSeenTime < state.settings.cutoffTime) {
    return 'cutoff';
  }
  return null;
}

async function runScrollLoop(): Promise<void> {
  if (!state) return;
  let noProgressScrolls = 0;
  log(`scroll targets found at start: ${findScrollTargets().length} (plus window)`);

  // Give the first GraphQL responses a moment before evaluating progress.
  await wait(randomDelay());

  while (state.active) {
    const stop = currentStopReason();
    if (stop) {
      finishCapture(stop);
      return;
    }

    // Enable DOM fallback if GraphQL has produced nothing yet. Checked before
    // the no-progress tally below so a page whose GraphQL shape we don't
    // recognize always gets a real DOM-fallback attempt before we give up.
    if (
      !state.domFallbackEnabled &&
      state.graphqlPostCount === 0 &&
      performance.now() - captureStartedAt > DOM_FALLBACK_DELAY_MS
    ) {
      enableDomFallback();
    }

    const before = countProgress();
    scrollStep();
    await wait(randomDelay());
    emitProgress(false);

    const after = countProgress();
    log(`scroll step: scanned=${state.scanned} new=${state.newListings} progress=${after - before}`);
    if (after > before) {
      noProgressScrolls = 0;
      continue;
    }

    // Don't count a no-progress scroll against the feed-end limit while a
    // DOM-fallback attempt is still pending — otherwise feed-end can fire in
    // ~2s, before the fallback (the only thing that catches pages whose
    // GraphQL shape we don't recognize) ever runs.
    const fallbackPending = state.graphqlPostCount === 0 && !state.domFallbackEnabled;
    if (fallbackPending) continue;

    noProgressScrolls += 1;
    if (noProgressScrolls >= FEED_END_SCROLL_LIMIT) {
      finishCapture('feed-end');
      return;
    }
  }
}

// "Progress" = posts new to this run and not already stored (incremental).
// When only already-known posts keep appearing, this stops advancing and the
// loop treats it as feed-end, ending the incremental refresh early.
function countProgress(): number {
  if (!state) return 0;
  let n = 0;
  for (const id of state.seenPostIds) {
    if (!state.knownPostIds.has(id)) n += 1;
  }
  return n;
}

// Facebook often nests the feed in a scrollable inner div (fixed side rails,
// scrollable middle column) rather than scrolling the document itself. Find
// the nearest scrollable ancestor of any visible feed/article node so we
// actually move the content, not just an inert outer page.
function findScrollTargets(): HTMLElement[] {
  const targets = new Set<HTMLElement>();
  const anchors = document.querySelectorAll<HTMLElement>('[role="feed"], [role="article"]');
  anchors.forEach((anchor) => {
    let el: HTMLElement | null = anchor;
    while (el && el !== document.documentElement) {
      const style = getComputedStyle(el);
      const scrollable = style.overflowY === 'auto' || style.overflowY === 'scroll';
      if (scrollable && el.scrollHeight > el.clientHeight + 40) {
        targets.add(el);
        break;
      }
      el = el.parentElement;
    }
  });
  return [...targets];
}

function scrollStep(): void {
  const amount = Math.round(window.innerHeight * (0.7 + Math.random() * 0.5));
  window.scrollBy({ top: amount, behavior: 'smooth' });
  for (const el of findScrollTargets()) {
    el.scrollBy({ top: amount, behavior: 'smooth' });
  }
}

// --------------------------------------------------------------------------
// Capture lifecycle
// --------------------------------------------------------------------------

function startCapture(settings: CaptureSettings, knownPostIds: string[]): void {
  if (state?.active) return;
  state = {
    active: true,
    cancelled: false,
    settings,
    seenPostIds: new Set(),
    knownPostIds: new Set(knownPostIds),
    oldestSeenTime: null,
    scanned: 0,
    newListings: 0,
    graphqlPostCount: 0,
    duplicatePostCount: 0,
    domFallbackEnabled: false,
    domObserver: null,
  };
  captureStartedAt = performance.now();
  log('capture started', {
    cutoffTime: settings.cutoffTime,
    cutoffAt: new Date(settings.cutoffTime * 1000).toISOString(),
    maxListings: settings.maxListings,
    knownPostIds: knownPostIds.length,
  });
  showOverlay();
  emitProgress(false);
  void runScrollLoop();
}

function cancelCapture(): void {
  if (!state || !state.active) return;
  state.cancelled = true;
  finishCapture('cancelled');
}

function finishCapture(stopReason: CaptureStopReason): void {
  if (!state || !state.active) return;
  log(
    `capture finished: ${stopReason} (scanned=${state.scanned}, new=${state.newListings}, ` +
      `graphqlPosts=${state.graphqlPostCount}, duplicates=${state.duplicatePostCount}, ` +
      `oldestSeen=${state.oldestSeenTime ?? 'none'}, domFallback=${state.domFallbackEnabled})`,
  );
  state.active = false;
  if (state.domObserver) {
    state.domObserver.disconnect();
    state.domObserver = null;
  }
  emitProgress(true, stopReason);
  removeOverlay();
}

function buildProgress(done: boolean, stopReason?: CaptureStopReason): CaptureProgress {
  return {
    scanned: state?.scanned ?? 0,
    newListings: state?.newListings ?? 0,
    oldestSeenTime: state?.oldestSeenTime ?? null,
    done,
    ...(stopReason ? { stopReason } : {}),
  };
}

function emitProgress(done: boolean, stopReason?: CaptureStopReason): void {
  const progress = buildProgress(done, stopReason);
  automationEvent('capture-progress', { progress });
  void sendMessage({ type: 'capture-progress', progress });
}

async function sendMessage(message: ExtensionMessage): Promise<void> {
  try {
    await browser.runtime.sendMessage(message);
  } catch {
    // Background may not have a listener yet during development — ignore.
  }
}

async function runtimeRequest<T>(message: ExtensionMessage): Promise<T> {
  return (await browser.runtime.sendMessage(message)) as T;
}

// --------------------------------------------------------------------------
// Progress overlay UI
// --------------------------------------------------------------------------

const OVERLAY_ID = 'fb-apartments-capture-overlay';
const OVERLAY_STYLE_ID = 'fb-apartments-capture-style';

function showOverlay(): void {
  if (document.getElementById(OVERLAY_ID)) return;

  if (!document.getElementById(OVERLAY_STYLE_ID)) {
    const style = document.createElement('style');
    style.id = OVERLAY_STYLE_ID;
    style.textContent = `
      @keyframes fbam-spin { to { transform: rotate(360deg); } }
      #${OVERLAY_ID} {
        position: fixed; inset: 0; z-index: 2147483647;
        display: flex; align-items: center; justify-content: center;
        background: rgba(15, 20, 25, 0.72); backdrop-filter: blur(2px);
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      }
      #${OVERLAY_ID} .fbam-card {
        background: #fff; color: #1c1e21; border-radius: 12px;
        padding: 28px 32px; min-width: 300px; text-align: center;
        box-shadow: 0 12px 40px rgba(0,0,0,0.35);
      }
      #${OVERLAY_ID} .fbam-spinner {
        width: 40px; height: 40px; margin: 0 auto 16px;
        border: 4px solid #e4e6eb; border-top-color: #1877f2; border-radius: 50%;
        animation: fbam-spin 0.9s linear infinite;
      }
      #${OVERLAY_ID} .fbam-title { font-size: 17px; font-weight: 600; margin-bottom: 12px; }
      #${OVERLAY_ID} .fbam-stat { font-size: 14px; margin: 4px 0; color: #444; }
      #${OVERLAY_ID} .fbam-stat b { color: #1877f2; font-size: 20px; }
      #${OVERLAY_ID} button {
        margin-top: 18px; padding: 9px 22px; border: none; border-radius: 8px;
        background: #e4e6eb; color: #1c1e21; font-size: 14px; font-weight: 600;
        cursor: pointer;
      }
      #${OVERLAY_ID} button:hover { background: #d8dadf; }
    `;
    document.head.appendChild(style);
  }

  const overlay = document.createElement('div');
  overlay.id = OVERLAY_ID;
  overlay.innerHTML = `
    <div class="fbam-card">
      <div class="fbam-spinner"></div>
      <div class="fbam-title">Capturing apartment listings…</div>
      <div class="fbam-stat"><b id="fbam-count">0</b> listings found</div>
      <div class="fbam-stat">Oldest post: <span id="fbam-oldest">—</span></div>
      <button id="fbam-cancel" type="button">Cancel</button>
    </div>
  `;
  document.body.appendChild(overlay);

  overlay
    .querySelector<HTMLButtonElement>('#fbam-cancel')
    ?.addEventListener('click', () => cancelCapture());
}

function updateOverlay(): void {
  if (!state) return;
  const countEl = document.getElementById('fbam-count');
  if (countEl) countEl.textContent = String(state.newListings);
  const oldestEl = document.getElementById('fbam-oldest');
  if (oldestEl) {
    oldestEl.textContent =
      state.oldestSeenTime === null
        ? '—'
        : new Date(state.oldestSeenTime * 1000).toLocaleDateString();
  }
}

function removeOverlay(): void {
  document.getElementById(OVERLAY_ID)?.remove();
}

// --------------------------------------------------------------------------
// Entry point
// --------------------------------------------------------------------------

export default defineContentScript({
  matches: ['*://*.facebook.com/*'],
  main() {
    browser.runtime.onMessage.addListener((message: ExtensionMessage) => {
      switch (message.type) {
        case 'start-capture':
          startCapture(message.settings, message.knownPostIds ?? []);
          break;
        case 'cancel-capture':
          cancelCapture();
          break;
      }
    });
  },
});
