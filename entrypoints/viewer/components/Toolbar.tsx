import { useRef } from 'react';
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

  const handleExport = async () => {
    const all = await db.listings.toArray();
    const blob = new Blob([JSON.stringify(all, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fb-apartments-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onToast(`Exported ${all.length} listings.`);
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
      <button onClick={handleExport}>Export</button>
      <button onClick={() => fileRef.current?.click()}>Import</button>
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
