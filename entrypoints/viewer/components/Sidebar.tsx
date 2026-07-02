import type { MouseEvent } from 'react';
import { db } from '@/src/db';
import type { ListingRecord, SearchCenter } from '@/src/types';
import { getEffective, distanceFromCenterKm } from '../listings';

interface Props {
  listings: ListingRecord[];
  center: SearchCenter | null;
  selectedId: string | null;
  onSelect: (postId: string) => void;
  /** postIds that appear to be reposts/duplicates of another listing. */
  duplicateIds: Set<string>;
}

function toggleFavorite(ev: MouseEvent, listing: ListingRecord) {
  ev.stopPropagation();
  void db.listings.update(listing.postId, { favorite: !listing.favorite, updatedAt: Date.now() });
}

function ageLabel(createdTime: number | null): string {
  if (createdTime == null) return '';
  const secs = Date.now() / 1000 - createdTime;
  const h = Math.floor(secs / 3600);
  if (h < 1) return 'just now';
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export default function Sidebar({ listings, center, selectedId, onSelect, duplicateIds }: Props) {
  return (
    <div className="sidebar-list">
      {listings.length === 0 && <div className="empty">No listings match.</div>}
      {listings.map((l) => {
        const e = getEffective(l);
        const dist = distanceFromCenterKm(l, center);
        return (
          <button
            key={l.postId}
            className={`row ${l.postId === selectedId ? 'sel' : ''} ${l.status === 'hidden' ? 'hidden-row' : ''}`}
            onClick={() => onSelect(l.postId)}
          >
            <div className="row-main">
              <span className="row-rent">{e.rent != null ? `$${e.rent}` : '$?'}</span>
              <span className="row-beds">
                {e.bedrooms != null ? `${e.bedrooms}bd` : ''}
                {e.bathrooms != null ? ` ${e.bathrooms}ba` : ''}
              </span>
              <button
                type="button"
                className={`star-btn ${l.favorite ? 'active' : ''}`}
                onClick={(ev) => toggleFavorite(ev, l)}
                title={l.favorite ? 'Remove favorite' : 'Mark favorite'}
              >
                {l.favorite ? '★' : '☆'}
              </button>
            </div>
            <div className="row-loc">
              {e.locationText ?? l.authorName ?? 'Unknown location'}
              {duplicateIds.has(l.postId) && (
                <span className="row-dup" title="Looks like a repost of another listing — check before assuming it's a separate unit">
                  possible duplicate
                </span>
              )}
            </div>
            <div className="row-age">
              {ageLabel(l.createdTime)}
              {dist != null && <span className="row-dist"> · {dist.toFixed(1)} km away</span>}
            </div>
          </button>
        );
      })}
    </div>
  );
}
