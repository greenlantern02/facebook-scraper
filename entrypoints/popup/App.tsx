import { useEffect, useState } from 'react';
import type {
  CaptureSettings,
  CaptureStopReason,
  ExtensionMessage,
  LastRunSummary,
} from '@/src/types';
import { db, getCityBias, setCityBias, getGoogleMapsApiKey, setGoogleMapsApiKey } from '@/src/db';
import { reverseGeocode } from '@/src/geocode';
import './App.css';

const GROUP_URL_KEY = 'groupUrl';
const FB_GROUP_URL_RE = /^https:\/\/(www\.|m\.)?facebook\.com\/groups\/[^/?#]+/i;

type Preset = '24h' | '3d' | '7d' | '30d' | 'custom';

const PRESETS: { id: Preset; label: string; seconds: number }[] = [
  { id: '24h', label: 'Last 24 hours', seconds: 24 * 60 * 60 },
  { id: '3d', label: 'Last 3 days', seconds: 3 * 24 * 60 * 60 },
  { id: '7d', label: 'Last 7 days', seconds: 7 * 24 * 60 * 60 },
  { id: '30d', label: 'Last 30 days', seconds: 30 * 24 * 60 * 60 },
];

const STOP_REASON_LABEL: Record<CaptureStopReason, string> = {
  cutoff: 'reached the time cutoff',
  cap: 'hit the max-listings cap',
  'feed-end': 'reached the end of the feed',
  cancelled: 'was cancelled',
  error: 'stopped on an error',
};

function relativeTime(epochSeconds: number): string {
  const deltaSec = Math.round(Date.now() / 1000 - epochSeconds);
  if (deltaSec < 60) return 'just now';
  const mins = Math.round(deltaSec / 60);
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

function App() {
  const [lastRun, setLastRun] = useState<LastRunSummary | null>(null);
  const [preset, setPreset] = useState<Preset>('7d');
  const [customDate, setCustomDate] = useState('');
  const [capEnabled, setCapEnabled] = useState(false);
  const [maxListings, setMaxListings] = useState('200');
  const [starting, setStarting] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [groupUrl, setGroupUrl] = useState('');
  const [groupUrlDetected, setGroupUrlDetected] = useState(false);
  const [cityBias, setCityBiasField] = useState('');
  const [googleMapsApiKey, setGoogleMapsApiKeyField] = useState('');
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  useEffect(() => {
    const msg: ExtensionMessage = { type: 'get-last-run-summary' };
    browser.runtime
      .sendMessage(msg)
      .then((res) => setLastRun((res as LastRunSummary | null) ?? null))
      .catch(() => setLastRun(null));

    (async () => {
      // If the tab the popup was opened from is a Facebook group page, use it
      // as the target group and remember it — no need to paste a URL in by hand.
      try {
        const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
        if (tab?.url && FB_GROUP_URL_RE.test(tab.url)) {
          setGroupUrl(tab.url);
          setGroupUrlDetected(true);
          await db.settings.put({ key: GROUP_URL_KEY, value: tab.url });
          return;
        }
      } catch {
        // tabs.query can fail in odd contexts (e.g. no active tab yet); fall
        // through to whatever was previously saved.
      }
      const entry = await db.settings.get(GROUP_URL_KEY);
      setGroupUrl((entry?.value as string | undefined) ?? '');
    })();

    getCityBias()
      .then((city) => setCityBiasField(city ?? ''))
      .catch(() => {});

    getGoogleMapsApiKey()
      .then((key) => setGoogleMapsApiKeyField(key ?? ''))
      .catch(() => {});
  }, []);

  function handleUseCurrentLocation() {
    setLocateError(null);
    if (!('geolocation' in navigator)) {
      setLocateError('Geolocation is not available in this browser.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const result = await reverseGeocode(pos.coords.latitude, pos.coords.longitude);
          if (!result) {
            setLocateError("Couldn't resolve a city for your current location.");
            return;
          }
          setCityBiasField(result.label);
          await setCityBias(result.label);
        } catch {
          setLocateError('Reverse geocoding failed — try again in a moment.');
        } finally {
          setLocating(false);
        }
      },
      (err) => {
        setLocating(false);
        setLocateError(err.message || 'Location permission denied.');
      },
      { timeout: 10000 },
    );
  }

  function computeCutoffTime(): number | null {
    if (preset === 'custom') {
      if (!customDate) return null;
      const ms = new Date(customDate).getTime();
      if (Number.isNaN(ms)) return null;
      return Math.floor(ms / 1000);
    }
    const found = PRESETS.find((p) => p.id === preset);
    if (!found) return null;
    return Math.floor(Date.now() / 1000) - found.seconds;
  }

  async function handleFetch() {
    const cutoffTime = computeCutoffTime();
    if (cutoffTime === null) return;

    let cap: number | null = null;
    if (capEnabled) {
      const parsed = parseInt(maxListings, 10);
      cap = Number.isNaN(parsed) || parsed <= 0 ? null : parsed;
    }

    const settings: CaptureSettings = { cutoffTime, maxListings: cap };
    const msg: ExtensionMessage = { type: 'start-capture', settings };

    setStarting(true);
    try {
      await browser.runtime.sendMessage(msg);
    } catch {
      // Background may not be wired up yet; ignore.
    } finally {
      setStarting(false);
    }
  }

  function handleOpenMap() {
    // Cast: WXT's generated PublicPath union won't include '/viewer.html' until
    // the viewer entrypoint is built alongside this one.
    const url = browser.runtime.getURL(
      '/viewer.html' as Parameters<typeof browser.runtime.getURL>[0],
    );
    browser.tabs.create({ url });
  }

  async function handleSaveSettings() {
    await db.settings.put({ key: GROUP_URL_KEY, value: groupUrl.trim() });
    await setCityBias(cityBias.trim());
    await setGoogleMapsApiKey(googleMapsApiKey.trim());
  }

  async function handleDeleteSaved() {
    setActionMessage(null);
    const [listingCount, rawCount] = await Promise.all([
      db.listings.count(),
      db.rawPosts.count(),
    ]);
    if (listingCount + rawCount === 0) {
      setActionMessage('No saved listings to delete.');
      return;
    }

    const ok = window.confirm(
      `Delete ${listingCount} saved listing(s) and ${rawCount} raw post(s)? This cannot be undone.`,
    );
    if (!ok) return;

    await db.transaction('rw', db.listings, db.rawPosts, async () => {
      await db.listings.clear();
      await db.rawPosts.clear();
    });
    setLastRun((prev) => (prev ? { ...prev, totalListings: 0 } : prev));
    setActionMessage('Deleted all saved listings.');
  }

  const fetchDisabled = starting || (preset === 'custom' && !customDate);

  return (
    <div className="popup">
      <header className="popup-header">
        <h1>FB Apartments Map</h1>
      </header>

      {lastRun && (
        <div className="last-run">
          <div className="last-run-line">
            Last fetch: <strong>{lastRun.totalListings}</strong> listings
          </div>
          <div className="last-run-sub">
            finished {relativeTime(lastRun.finishedAt)} &middot;{' '}
            {STOP_REASON_LABEL[lastRun.stopReason]}
          </div>
        </div>
      )}

      <section className="capture">
        <label className="field-label">How far back</label>
        <div className="preset-grid">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`preset ${preset === p.id ? 'active' : ''}`}
              onClick={() => setPreset(p.id)}
            >
              {p.label}
            </button>
          ))}
          <button
            type="button"
            className={`preset ${preset === 'custom' ? 'active' : ''}`}
            onClick={() => setPreset('custom')}
          >
            Since date
          </button>
        </div>

        {preset === 'custom' && (
          <input
            type="date"
            className="date-input"
            value={customDate}
            onChange={(e) => setCustomDate(e.target.value)}
          />
        )}

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={capEnabled}
            onChange={(e) => setCapEnabled(e.target.checked)}
          />
          Limit max listings
        </label>
        {capEnabled && (
          <input
            type="number"
            min="1"
            className="number-input"
            value={maxListings}
            onChange={(e) => setMaxListings(e.target.value)}
          />
        )}

        <button
          type="button"
          className="primary fetch-btn"
          onClick={handleFetch}
          disabled={fetchDisabled}
        >
          {starting ? 'Starting…' : 'Fetch listings'}
        </button>
      </section>

      <section className="actions">
        <button type="button" className="secondary" onClick={handleOpenMap}>
          Open map
        </button>
        <button type="button" className="secondary danger" onClick={handleDeleteSaved}>
          Delete saved
        </button>
        {actionMessage && <div className="action-message">{actionMessage}</div>}
      </section>

      <section className="settings">
        <button
          type="button"
          className="settings-toggle"
          onClick={() => setShowSettings((s) => !s)}
        >
          {showSettings ? '▾' : '▸'} Settings
        </button>
        {showSettings && (
          <div className="settings-body">
            <label className="field-label">
              Facebook group URL
              {groupUrlDetected && <span className="detected-tag"> · detected from current tab</span>}
            </label>
            <input
              type="text"
              className="text-input"
              placeholder="https://www.facebook.com/groups/…"
              value={groupUrl}
              onChange={(e) => {
                setGroupUrl(e.target.value);
                setGroupUrlDetected(false);
              }}
            />
            <label className="field-label">City bias (geocoding)</label>
            <div className="field-row">
              <input
                type="text"
                className="text-input"
                placeholder="e.g. Monterrey"
                value={cityBias}
                onChange={(e) => setCityBiasField(e.target.value)}
              />
              <button
                type="button"
                className="secondary"
                onClick={handleUseCurrentLocation}
                disabled={locating}
              >
                {locating ? 'Locating…' : 'Use current location'}
              </button>
            </div>
            {locateError && <div className="field-error">{locateError}</div>}
            <label className="field-label">
              Google Maps API key (optional)
              <span className="field-hint">
                {' '}
                — fallback for building names the free map (OpenStreetMap) doesn't know. Needs a
                Places API key from Google Cloud Console.
              </span>
            </label>
            <input
              type="password"
              className="text-input"
              placeholder="AIza…"
              value={googleMapsApiKey}
              onChange={(e) => setGoogleMapsApiKeyField(e.target.value)}
            />
            <button
              type="button"
              className="secondary"
              onClick={handleSaveSettings}
            >
              Save settings
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

export default App;
