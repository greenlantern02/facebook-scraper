import type { FilterState, SortKey } from '../listings';

interface Props {
  filters: FilterState;
  onChange: (next: FilterState) => void;
  resultCount: number;
  reviewCount: number;
}

const AGE_PRESETS: { label: string; seconds: number | null }[] = [
  { label: 'Any age', seconds: null },
  { label: '24h', seconds: 24 * 3600 },
  { label: '3d', seconds: 3 * 24 * 3600 },
  { label: '7d', seconds: 7 * 24 * 3600 },
  { label: '30d', seconds: 30 * 24 * 3600 },
];

export default function FilterBar({ filters, onChange, resultCount, reviewCount }: Props) {
  const set = (patch: Partial<FilterState>) => onChange({ ...filters, ...patch });
  const num = (v: string): number | null => (v.trim() === '' ? null : Number(v));

  return (
    <div className="filterbar">
      <div className="frow">
        <input
          className="kw"
          placeholder="Search text…"
          value={filters.keyword}
          onChange={(e) => set({ keyword: e.target.value })}
        />
      </div>

      <div className="frow">
        <input
          type="number"
          placeholder="Min $"
          value={filters.minRent ?? ''}
          onChange={(e) => set({ minRent: num(e.target.value) })}
        />
        <input
          type="number"
          placeholder="Max $"
          value={filters.maxRent ?? ''}
          onChange={(e) => set({ maxRent: num(e.target.value) })}
        />
        <input
          type="number"
          placeholder="Min beds"
          value={filters.minBeds ?? ''}
          onChange={(e) => set({ minBeds: num(e.target.value) })}
        />
        <input
          type="number"
          placeholder="Min baths"
          value={filters.minBaths ?? ''}
          onChange={(e) => set({ minBaths: num(e.target.value) })}
        />
      </div>

      <div className="frow">
        <select
          value={filters.maxAgeSeconds ?? ''}
          onChange={(e) =>
            set({ maxAgeSeconds: e.target.value === '' ? null : Number(e.target.value) })
          }
        >
          {AGE_PRESETS.map((p) => (
            <option key={p.label} value={p.seconds ?? ''}>
              {p.label}
            </option>
          ))}
        </select>
        <input
          type="date"
          title="On/after date"
          value={filters.customAfterDate ?? ''}
          onChange={(e) => set({ customAfterDate: e.target.value || null })}
        />
        <select value={filters.sort} onChange={(e) => set({ sort: e.target.value as SortKey })}>
          <option value="newest">Newest</option>
          <option value="cheapest">Cheapest</option>
          {filters.center && <option value="nearest">Nearest</option>}
        </select>
      </div>

      <div className="frow toggles">
        <label>
          <input
            type="checkbox"
            checked={filters.hideSeen}
            onChange={(e) => set({ hideSeen: e.target.checked })}
          />
          Hide seen
        </label>
        <label>
          <input
            type="checkbox"
            checked={filters.reviewOnly}
            onChange={(e) => set({ reviewOnly: e.target.checked })}
          />
          Review queue ({reviewCount})
        </label>
        <label>
          <input
            type="checkbox"
            checked={filters.favoritesOnly}
            onChange={(e) => set({ favoritesOnly: e.target.checked })}
          />
          ★ Favorites only
        </label>
        <span className="count">{resultCount} shown</span>
      </div>
    </div>
  );
}
