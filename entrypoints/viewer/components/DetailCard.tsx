import { useEffect, useState } from 'react';
import { db } from '@/src/db';
import type { ListingRecord, ListingStatus, ListingOverrides } from '@/src/types';
import { getEffective } from '../listings';
import ConfidenceBadge from './ConfidenceBadge';

interface Props {
  listing: ListingRecord;
  onClose: () => void;
}

async function saveOverrides(listing: ListingRecord, patch: Partial<ListingOverrides>) {
  await db.listings.update(listing.postId, {
    overrides: { ...listing.overrides, ...patch },
    updatedAt: Date.now(),
  });
}

async function setStatus(postId: string, status: ListingStatus) {
  await db.listings.update(postId, { status, updatedAt: Date.now() });
}

async function toggleFavorite(listing: ListingRecord) {
  await db.listings.update(listing.postId, { favorite: !listing.favorite, updatedAt: Date.now() });
}

export default function DetailCard({ listing, onClose }: Props) {
  const e = getEffective(listing);
  const p = listing.parsed;

  const [rent, setRent] = useState('');
  const [beds, setBeds] = useState('');
  const [baths, setBaths] = useState('');
  const [loc, setLoc] = useState('');

  useEffect(() => {
    setRent(e.rent != null ? String(e.rent) : '');
    setBeds(e.bedrooms != null ? String(e.bedrooms) : '');
    setBaths(e.bathrooms != null ? String(e.bathrooms) : '');
    setLoc(e.locationText ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listing.postId]);

  const commitNumber = (raw: string, key: 'rent' | 'bedrooms' | 'bathrooms') => {
    const n = raw.trim() === '' ? undefined : Number(raw);
    if (n !== undefined && Number.isNaN(n)) return;
    saveOverrides(listing, { [key]: n });
  };

  return (
    <div className="detail" onClick={(ev) => ev.stopPropagation()}>
      <div className="detail-head">
        <div className="detail-title">
          {e.rent != null ? `$${e.rent}` : 'Rent unknown'}
          {e.bedrooms != null ? ` · ${e.bedrooms} bd` : ''}
          {e.bathrooms != null ? ` · ${e.bathrooms} ba` : ''}
        </div>
        <button
          type="button"
          className={`star-btn ${listing.favorite ? 'active' : ''}`}
          onClick={() => toggleFavorite(listing)}
          title={listing.favorite ? 'Remove favorite' : 'Mark favorite'}
        >
          {listing.favorite ? '★' : '☆'}
        </button>
        <button className="icon-btn" onClick={onClose}>✕</button>
      </div>

      <div className="status-row">
        {(['new', 'reviewed', 'hidden'] as ListingStatus[]).map((s) => (
          <button
            key={s}
            className={`status-btn ${listing.status === s ? 'active' : ''}`}
            onClick={() => setStatus(listing.postId, s)}
          >
            {s}
          </button>
        ))}
      </div>

      {listing.imageUrls.length > 0 && (
        <div className="photos">
          {listing.imageUrls.map((u, i) => (
            <img key={i} src={u} alt="" loading="lazy" />
          ))}
        </div>
      )}

      <div className="edit-grid">
        <label>
          Rent
          <input
            value={rent}
            onChange={(ev) => setRent(ev.target.value)}
            onBlur={() => commitNumber(rent, 'rent')}
            inputMode="numeric"
          />
          <ConfidenceBadge level={p.rent.confidence} />
        </label>
        <label>
          Beds
          <input
            value={beds}
            onChange={(ev) => setBeds(ev.target.value)}
            onBlur={() => commitNumber(beds, 'bedrooms')}
            inputMode="numeric"
          />
          <ConfidenceBadge level={p.bedrooms.confidence} />
        </label>
        <label>
          Baths
          <input
            value={baths}
            onChange={(ev) => setBaths(ev.target.value)}
            onBlur={() => commitNumber(baths, 'bathrooms')}
            inputMode="numeric"
          />
          <ConfidenceBadge level={p.bathrooms.confidence} />
        </label>
        <label className="wide">
          Location
          <input
            value={loc}
            onChange={(ev) => setLoc(ev.target.value)}
            onBlur={() =>
              saveOverrides(listing, { locationText: loc.trim() === '' ? undefined : loc.trim() })
            }
          />
          <ConfidenceBadge level={p.locationText.confidence} />
        </label>
      </div>

      <div className="detail-meta">
        <span>
          Geocode:{' '}
          {listing.geocode
            ? `${listing.geocode.displayName} (${listing.geocode.confidence})`
            : 'none'}
        </span>
        {(e.lat != null && e.lon != null) && (
          <span>
            {e.lat.toFixed(5)}, {e.lon.toFixed(5)} · drag its marker to fix
          </span>
        )}
      </div>

      {listing.permalink && (
        <a className="perma" href={listing.permalink} target="_blank" rel="noreferrer">
          Open original post ↗
        </a>
      )}

      <div className="chips">
        {p.petsAllowed.value != null && (
          <span className="chip">{p.petsAllowed.value ? 'Pets ok' : 'No pets'}</span>
        )}
        {p.furnished.value != null && (
          <span className="chip">{p.furnished.value ? 'Furnished' : 'Unfurnished'}</span>
        )}
        {p.isStudio.value && <span className="chip">Studio</span>}
        {p.availableDate.value && <span className="chip">Avail: {p.availableDate.value}</span>}
        {p.contact.value && <span className="chip">{p.contact.value}</span>}
      </div>

      <details className="raw">
        <summary>Raw text</summary>
        <pre>{listing.rawText}</pre>
      </details>
    </div>
  );
}
