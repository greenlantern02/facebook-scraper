import { useMemo, useState, useCallback } from 'react';
import { MapContainer, TileLayer } from 'react-leaflet';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/src/db';
import {
  applyFilters,
  needsReview,
  hasPosition,
  defaultFilters,
  type FilterState,
} from './listings';
import ClusterLayer from './components/ClusterLayer';
import Sidebar from './components/Sidebar';
import FilterBar from './components/FilterBar';
import DetailCard from './components/DetailCard';
import Toolbar from './components/Toolbar';

const FALLBACK_CENTER: [number, number] = [40.7128, -74.006];

export default function App() {
  const listings = useLiveQuery(() => db.listings.toArray(), [], []);
  const [filters, setFilters] = useState<FilterState>(defaultFilters);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 4000);
  }, []);

  const filtered = useMemo(() => applyFilters(listings, filters), [listings, filters]);
  const reviewCount = useMemo(() => listings.filter(needsReview).length, [listings]);

  const placed = useMemo(() => filtered.filter(hasPosition), [filtered]);
  const unplaced = useMemo(() => filtered.filter((l) => !hasPosition(l)), [filtered]);

  const initialCenter = useMemo<[number, number]>(() => {
    const first = listings.find(hasPosition);
    if (!first) return FALLBACK_CENTER;
    const o = first.overrides;
    return [o.lat ?? first.geocode!.lat, o.lon ?? first.geocode!.lon];
  }, [listings]);

  const handleDragEnd = useCallback(async (postId: string, lat: number, lon: number) => {
    const rec = await db.listings.get(postId);
    if (!rec) return;
    await db.listings.update(postId, {
      overrides: { ...rec.overrides, lat, lon },
      updatedAt: Date.now(),
    });
    showToast('Marker location saved.');
  }, [showToast]);

  const selected = selectedId ? listings.find((l) => l.postId === selectedId) ?? null : null;

  return (
    <div className="app">
      <Toolbar listings={listings} onToast={showToast} />

      <div className="body">
        <aside className="sidebar">
          <FilterBar
            filters={filters}
            onChange={setFilters}
            resultCount={filtered.length}
            reviewCount={reviewCount}
          />
          <Sidebar listings={filtered} selectedId={selectedId} onSelect={setSelectedId} />
          {unplaced.length > 0 && (
            <div className="unplaced-note">
              {unplaced.length} listing(s) have no location — open one and set it via the Location
              field or by dragging.
            </div>
          )}
        </aside>

        <main className="map-wrap">
          <MapContainer center={initialCenter} zoom={11} className="map">
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            <ClusterLayer
              listings={placed}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onDragEnd={handleDragEnd}
            />
          </MapContainer>

          {selected && (
            <div className="detail-overlay" onClick={() => setSelectedId(null)}>
              <DetailCard listing={selected} onClose={() => setSelectedId(null)} />
            </div>
          )}
        </main>
      </div>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
