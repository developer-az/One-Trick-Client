import { useEffect, useMemo, useState } from 'react';
import type { LeagueMode } from '../../logic/mayhem/mode';
import { AUGMENT_URL, MODE_REFERENCE, referenceAugments } from '../../logic/mayhem/reference';
import { Card } from '../ui';

export function ModeReference({ mode, onChange }: { mode: LeagueMode; onChange: (mode: LeagueMode) => void }) {
  const [query, setQuery] = useState('');
  const [catalog, setCatalog] = useState<unknown>();
  const hasPool = mode === 'KIWI' || mode === 'KIWI_JADE' || mode === 'CHERRY';
  useEffect(() => {
    if (!hasPool || catalog !== undefined) return;
    const controller = new AbortController();
    void fetch(AUGMENT_URL, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]), credentials: 'omit' })
      .then(response => {
        if (!response.ok) throw new Error(String(response.status));
        return response.json();
      })
      .then(data => { if (!controller.signal.aborted) setCatalog(data); })
      .catch(() => { if (!controller.signal.aborted) setCatalog(null); });
    return () => controller.abort();
  }, [hasPool, catalog]);
  const pool = useMemo(() => referenceAugments(catalog, mode), [catalog, mode]);
  const matches = pool.filter(item => `${item.name} ${item.rarity} ${item.summary ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="mode-reference" className="font-medium">Mode reference</label>
        <select id="mode-reference" className="ot-input" value={mode}
          onChange={event => { onChange(event.target.value as LeagueMode); setQuery(''); }}>
          {Object.entries(MODE_REFERENCE).map(([key, [name]]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </div>
      <p className="ot-muted text-sm my-2">{MODE_REFERENCE[mode][1]}</p>
      {hasPool && (pool.length ? <>
        <input type="search" className="ot-input w-full" aria-label="Search the augment pool"
          placeholder="Search by augment, rarity or effect…" value={query} onChange={event => setQuery(event.target.value)} />
        <p className="text-xs ot-muted my-2" role="status">{matches.length} of {pool.length} augments · CommunityDragon · English</p>
        <ul className="max-h-48 overflow-y-auto divide-y divide-[color:var(--ot-border)]">
          {matches.map(item => <li key={item.id} className="py-2 text-sm">
            <strong>{item.name}</strong> <span className="ot-muted">{item.rarity}</span>
            {item.summary && <p className="ot-muted">{item.summary.replace(/@SpellName@/g, 'an ability').replace(/@[^@]+@/g, '…')}</p>}
          </li>)}
        </ul>
      </> : <p role="status" className="text-sm ot-muted">
        {catalog === undefined ? 'Loading CommunityDragon…' : 'CommunityDragon pool unavailable. '}
        {catalog !== undefined && <button className="ot-btn ot-btn-sm" onClick={() => setCatalog(undefined)}>Retry</button>}
      </p>)}
    </Card>
  );
}
