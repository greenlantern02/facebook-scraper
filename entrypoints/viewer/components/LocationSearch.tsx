import { useState } from 'react';
import { enqueueGeocode, reverseGeocode } from '@/src/geocode';
import type { SearchCenter } from '@/src/types';

interface Props {
  center: SearchCenter | null;
  radiusKm: number | null;
  onChange: (center: SearchCenter | null, radiusKm: number | null) => void;
}

const RADIUS_OPTIONS_KM = [1, 2, 5, 10, 20, 50];

export default function LocationSearch({ center, radiusKm, onChange }: Props) {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSearch() {
    const q = query.trim();
    if (!q) return;
    setError(null);
    setSearching(true);
    try {
      const result = await enqueueGeocode(q);
      if (!result) {
        setError(`Couldn't find "${q}".`);
        return;
      }
      onChange({ lat: result.lat, lon: result.lon, label: q }, radiusKm ?? 5);
    } catch {
      setError('Search failed — try again in a moment.');
    } finally {
      setSearching(false);
    }
  }

  function handleUseMyLocation() {
    setError(null);
    if (!('geolocation' in navigator)) {
      setError('Geolocation is not available in this browser.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        let label = 'My location';
        try {
          const rev = await reverseGeocode(latitude, longitude);
          if (rev) label = rev.label;
        } catch {
          // Keep the generic label if reverse geocoding fails.
        } finally {
          setLocating(false);
        }
        onChange({ lat: latitude, lon: longitude, label }, radiusKm ?? 5);
      },
      (err) => {
        setLocating(false);
        setError(err.message || 'Location permission denied.');
      },
      { timeout: 10000 },
    );
  }

  function handleClear() {
    setError(null);
    onChange(null, radiusKm);
  }

  return (
    <div className="location-search">
      <div className="frow">
        <input
          className="kw"
          placeholder="Landmark, address, or place…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleSearch();
          }}
        />
        <button type="button" onClick={handleSearch} disabled={searching || !query.trim()}>
          {searching ? '…' : 'Go'}
        </button>
      </div>
      <div className="frow">
        <button type="button" onClick={handleUseMyLocation} disabled={locating}>
          {locating ? 'Locating…' : '📍 Use my location'}
        </button>
        {center && (
          <button type="button" onClick={handleClear}>
            Clear
          </button>
        )}
      </div>

      {center && (
        <div className="frow">
          <span className="center-label">{center.label}</span>
          <select
            value={radiusKm ?? 5}
            onChange={(e) => onChange(center, Number(e.target.value))}
          >
            {RADIUS_OPTIONS_KM.map((km) => (
              <option key={km} value={km}>
                within {km} km
              </option>
            ))}
          </select>
        </div>
      )}

      {error && <div className="field-error">{error}</div>}
    </div>
  );
}
