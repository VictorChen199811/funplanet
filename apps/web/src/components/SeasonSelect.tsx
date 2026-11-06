import type { Season } from '@funplanet/shared';

export function SeasonSelect({ seasons, value, onChange }: { seasons: Season[]; value: number | null; onChange: (id: number) => void }) {
  if (seasons.length < 2) return null;
  return (
    <label className="field" style={{ maxWidth: '16rem' }}>
      <span className="field-label">賽季</span>
      <select className="select" value={value ?? ''} onChange={(e) => onChange(Number(e.target.value))}>
        {seasons.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </label>
  );
}
