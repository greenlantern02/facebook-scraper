import { useEffect, useMemo, useState, useCallback } from 'react';
import { MapContainer, TileLayer } from 'react-leaflet';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  db,
  getSearchCenter,
  setSearchCenter,
  getSearchRadiusKm,
  setSearchRadiusKm,
  DEFAULT_MAP_CENTER,
} from '@/src/db';
import type { SearchCenter } from '@/src/types';
import {
  applyFilters,
  hasPosition,
  defaultFilters,
  type FilterState,
} from './listings';
import { findDuplicateGroups } from '@/src/parser/duplicates';
import ClusterLayer from './components/ClusterLayer';
import SearchCircle from './components/SearchCircle';
import Sidebar from './components/Sidebar';
import FilterBar from './components/FilterBar';
import LocationSearch from './components/LocationSearch';
import DetailCard from './components/DetailCard';
import Toolbar from './components/Toolbar';

export default function App() {
  const listings = useLiveQuery(() => db.listings.toArray(), [], []);
  const [filters, setFilters] = useState<FilterState>(defaultFilters);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 4000);
  }, []);

  // Load a previously-set search center/radius once, so it's sticky across reloads.
  useEffect(() => {
    (async () => {
      const [center, radiusKm] = await Promise.all([getSearchCenter(), getSearchRadiusKm()]);
      if (center) {
        setFilters((f) => ({ ...f, center, radiusKm: radiusKm ?? f.radiusKm }));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCenterChange = useCallback((center: SearchCenter | null, radiusKm: number | null) => {
    setFilters((f) => ({ ...f, center, radiusKm }));
    void setSearchCenter(center);
    void setSearchRadiusKm(radiusKm);
  }, []);

  const filtered = useMemo(() => applyFilters(listings, filters), [listings, filters]);

  // Duplicate/repost detection runs over the full set (it's a property of the
  // data, not the current filter). A postId is in here when another listing is
  // judged the same unit reposted.
  const duplicateIds = useMemo(() => {
    const set = new Set<string>();
    for (const group of findDuplicateGroups(listings)) {
      for (const id of group) set.add(id);
    }
    return set;
  }, [listings]);

  const placed = useMemo(() => filtered.filter(hasPosition), [filtered]);
  const unplaced = useMemo(() => filtered.filter((l) => !hasPosition(l)), [filtered]);

  // Center on the centroid of all placed pins so the map opens showing
  // everything at once, rather than on one arbitrary listing.
  const initialCenter = useMemo<[number, number]>(() => {
    const withPosition = listings.filter(hasPosition);
    if (withPosition.length === 0) return DEFAULT_MAP_CENTER;
    const sum = withPosition.reduce(
      (acc, l) => {
        const o = l.overrides;
        return [acc[0] + (o.lat ?? l.geocode!.lat), acc[1] + (o.lon ?? l.geocode!.lon)];
      },
      [0, 0],
    );
    return [sum[0] / withPosition.length, sum[1] / withPosition.length];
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
          <LocationSearch
            center={filters.center}
            radiusKm={filters.radiusKm}
            onChange={handleCenterChange}
          />
          <FilterBar
            filters={filters}
            onChange={setFilters}
            resultCount={filtered.length}
          />
          <Sidebar
            listings={filtered}
            center={filters.center}
            selectedId={selectedId}
            onSelect={setSelectedId}
            duplicateIds={duplicateIds}
          />
          {unplaced.length > 0 && (
            <div className="unplaced-note">
              {unplaced.length} listing(s) have no location — open one and set it via the Location
              field or by dragging.
            </div>
          )}
        </aside>

        <main className="map-wrap">
          <MapContainer center={initialCenter} zoom={11} className="map">
            {/* CARTO's basemap CDN, not the OSM tile server directly: browser
                extension pages send no Referer header, and osm.org's tile
                usage policy hard-blocks tile requests without one. */}
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
              url="https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png"
              subdomains="abcd"
            />
            <ClusterLayer
              listings={placed}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onDragEnd={handleDragEnd}
            />
            <SearchCircle
              center={filters.center}
              radiusKm={filters.radiusKm}
              onCenterMove={(lat, lon) =>
                handleCenterChange(
                  filters.center ? { ...filters.center, lat, lon } : { lat, lon, label: 'Custom location' },
                  filters.radiusKm,
                )
              }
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
