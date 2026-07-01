import type { ListingRecord } from '@/src/types';
import { getEffective, needsReview } from '../listings';

interface Props {
  listings: ListingRecord[];
  selectedId: string | null;
  onSelect: (postId: string) => void;
}

function ageLabel(createdTime: number | null): string {
  if (createdTime == null) return '';
  const secs = Date.now() / 1000 - createdTime;
  const h = Math.floor(secs / 3600);
  if (h < 1) return 'just now';
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export default function Sidebar({ listings, selectedId, onSelect }: Props) {
  return (
    <div className="sidebar-list">
      {listings.length === 0 && <div className="empty">No listings match.</div>}
      {listings.map((l) => {
        const e = getEffective(l);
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
              {needsReview(l) && <span className="row-flag">review</span>}
            </div>
            <div className="row-loc">{e.locationText ?? l.authorName ?? 'Unknown location'}</div>
            <div className="row-age">{ageLabel(l.createdTime)}</div>
          </button>
        );
      })}
    </div>
  );
}
