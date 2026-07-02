import { useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { db } from '@/src/db';
import type { ListingRecord, ExtensionMessage } from '@/src/types';

interface Props {
  listings: ListingRecord[];
  onToast: (msg: string) => void;
}

function isListingRecord(x: unknown): x is ListingRecord {
  return (
    typeof x === 'object' &&
    x !== null &&
    typeof (x as ListingRecord).postId === 'string' &&
    typeof (x as ListingRecord).parsed === 'object'
  );
}

export default function Toolbar({ listings, onToast }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [regeocoding, setRegeocoding] = useState<{ done: number; total: number } | null>(null);
  const [reclassifying, setReclassifying] = useState<{ done: number; total: number } | null>(null);

  useEffect(() => {
    const listener = (message: ExtensionMessage) => {
      if (message.type === 'regeocode-progress') {
        setRegeocoding({ done: message.done, total: message.total });
        if (message.done >= message.total) {
          setTimeout(() => setRegeocoding(null), 1500);
        }
      } else if (message.type === 'reclassify-progress') {
        setReclassifying({ done: message.done, total: message.total });
        if (message.done >= message.total) {
          setTimeout(() => setReclassifying(null), 1500);
        }
      }
    };
    browser.runtime.onMessage.addListener(listener);
    return () => browser.runtime.onMessage.removeListener(listener);
  }, []);

  function downloadJson(filename: string, data: unknown) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const handleRefresh = async () => {
    const maxCreated = listings.reduce(
      (m, l) => (l.createdTime != null && l.createdTime > m ? l.createdTime : m),
      0,
    );
    // Fall back to 30 days ago if we have no timestamped posts yet.
    const cutoffTime = maxCreated > 0 ? maxCreated : Math.floor(Date.now() / 1000) - 30 * 24 * 3600;
    const message: ExtensionMessage = {
      type: 'start-capture',
      settings: { cutoffTime, maxListings: null },
    };
    try {
      await browser.runtime.sendMessage(message);
      onToast('Refresh started — check the Facebook tab for progress.');
    } catch {
      onToast('Refresh requested (no background listener responded yet).');
    }
  };

  const handleRegeocode = async () => {
    if (listings.length === 0) {
      onToast('No saved listings to re-geocode.');
      return;
    }
    const ok = window.confirm(
      `Re-geocode all ${listings.length} saved listing(s)? Manual location overrides are kept, everything else is redone.`,
    );
    if (!ok) return;

    setRegeocoding({ done: 0, total: listings.length });
    const message: ExtensionMessage = { type: 'regeocode-all' };
    try {
      await browser.runtime.sendMessage(message);
    } catch {
      onToast('Re-geocode requested (no background listener responded yet).');
    }
  };

  const handleReclassify = async () => {
    if (listings.length === 0) {
      onToast('No saved listings to re-classify.');
      return;
    }
    const ok = window.confirm(
      `Re-classify all ${listings.length} saved listing(s)? Any that no longer look like a rental listing will be deleted permanently — this cannot be undone, and manual overrides do not protect a listing from deletion.`,
    );
    if (!ok) return;

    setReclassifying({ done: 0, total: listings.length });
    const message: ExtensionMessage = { type: 'reclassify-all' };
    try {
      await browser.runtime.sendMessage(message);
    } catch {
      onToast('Re-classify requested (no background listener responded yet).');
    }
  };

  const handleExport = async () => {
    const all = await db.listings.toArray();
    downloadJson(`fb-apartments-${new Date().toISOString().slice(0, 10)}.json`, all);
    onToast(`Exported ${all.length} listings.`);
  };

  const handleExportRaw = async () => {
    const raw = await db.rawPosts.orderBy('capturedAt').toArray();
    downloadJson(`fb-apartments-raw-${new Date().toISOString().slice(0, 10)}.json`, raw);
    onToast(`Exported ${raw.length} raw posts.`);
  };

  const handleExportLogs = async () => {
    const logs = await db.logs.orderBy('timestamp').toArray();
    downloadJson(`fb-apartments-logs-${new Date().toISOString().slice(0, 10)}.json`, logs);
    onToast(`Exported ${logs.length} log entries.`);
  };

  const handleDeleteSaved = async () => {
    const listingCount = await db.listings.count();
    const rawCount = await db.rawPosts.count();
    if (listingCount + rawCount === 0) {
      onToast('No saved listings to delete.');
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
    onToast('Deleted all saved listings.');
  };

  const handleImportFile = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text());
      if (!Array.isArray(parsed)) {
        onToast('Import failed: file is not a JSON array.');
        return;
      }
      const valid = parsed.filter(isListingRecord) as ListingRecord[];
      if (valid.length === 0) {
        onToast('Import failed: no valid listing records found.');
        return;
      }
      await db.listings.bulkPut(valid);
      onToast(`Imported ${valid.length} listings${valid.length < parsed.length ? ` (skipped ${parsed.length - valid.length})` : ''}.`);
    } catch {
      onToast('Import failed: could not parse JSON.');
    }
  };

  return (
    <div className="toolbar">
      <h1>FB Apartments</h1>
      <div className="spacer" />
      <button onClick={handleRefresh}>Refresh</button>
      <button onClick={handleRegeocode} disabled={regeocoding !== null}>
        {regeocoding ? `Re-geocoding… ${regeocoding.done}/${regeocoding.total}` : 'Re-geocode all'}
      </button>
      <button onClick={handleReclassify} disabled={reclassifying !== null}>
        {reclassifying ? `Re-classifying… ${reclassifying.done}/${reclassifying.total}` : 'Re-classify all'}
      </button>
      <button onClick={handleExport}>Export</button>
      <button onClick={handleExportRaw}>Export raw</button>
      <button onClick={handleExportLogs}>Export logs</button>
      <button onClick={() => fileRef.current?.click()}>Import</button>
      <button onClick={handleDeleteSaved}>Delete saved</button>
      <input
        ref={fileRef}
        type="file"
        accept="application/json"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleImportFile(f);
          e.target.value = '';
        }}
      />
    </div>
  );
}
