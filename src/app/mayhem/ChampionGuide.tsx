import type { ReactNode } from 'react';
import { Badge, Card, CardHeader } from '../ui';
import type { Guide } from './guide';

function Options({ rows }: { rows: Array<{ rate: string | null; items: string[] }> }) {
  return rows.length ? <ul className="space-y-1 mt-1">
    {rows.map(({ items, rate }, i) => <li key={i} className="flex gap-2 items-baseline">
      <span className="shrink-0 tabular-nums ot-muted">{rate ?? '—'}</span>
      <span>{items.join(' · ')}</span>
    </li>)}
  </ul> : <p className="ot-muted">No items listed.</p>;
}

function Entry({ row, children }: {
  row: { tier: string | null; description: string };
  children: ReactNode;
}) {
  return <li className="py-2">
    <div className="flex flex-wrap items-center gap-2">
      <Badge tone={row.tier ? 'gold' : 'muted'}>{row.tier ? `Tier ${row.tier}` : 'Unrated'}</Badge>
      {children}
    </div>
    <p className="mt-1 ot-muted">{row.description || 'Description unavailable.'}</p>
  </li>;
}

export function ChampionGuide({ name, guide: { build, augments, combos } }: { name: string; guide: Guide }) {
  const skills = build?.skills;
  const linked = new Set<string>();
  function link(url: string | undefined, label: string) {
    if (!url || linked.has(url)) return label;
    linked.add(url);
    return <a href={url} target="_blank" rel="noreferrer">{label}</a>;
  }
  function source(data: { patch: string; date: string; url?: string }, section: string) {
    return <span className="text-xs">
      {link(data.url ?? 'https://arammayhem.com/', `${name} ${section} on arammayhem.com`)}
      {' · '}Patch {data.patch} · {data.date}
    </span>;
  }
  return <div className="space-y-3 text-sm break-words">
    <p className="text-xs ot-muted">Champion data from arammayhem.com is third-party data, not part of the CC BY 4.0 dataset; figures cover a limited sample of matches.</p>
    {build && <Card>
      <CardHeader title={`${name} builds`} sub={source(build, 'builds')} />
      <p className="ot-muted mb-3">Percentages show how often each option appeared. Older item groups may be stale.</p>
      <div className="grid gap-4 md:grid-cols-2">
        {build.stages.map(({ stage, since, options }) => <div key={stage} className="min-w-0">
          <h3 className="font-semibold capitalize">{stage}</h3>
          <span className="text-xs ot-muted">{since ? `Unchanged since ${since}` : 'Date unknown'}</span>
          {since && since < build.date && <> <Badge tone="amber">Older data</Badge></>}
          <Options rows={options} />
        </div>)}
      </div>
      <h3 className="mt-4 font-semibold">Six-item sets <span className="ot-muted font-normal">· unordered</span></h3>
      {!build.sets.length && <p className="ot-muted">No sets listed.</p>}
      {build.sets.map(({ kinds, options }, i) => <div className="mt-2" key={i}>
        <Badge tone="teal">{kinds.join(' / ') || 'Other'}</Badge>
        <Options rows={options} />
      </div>)}
      <h3 className="mt-4 font-semibold">Skill order</h3>
      {skills ? <>
        <p className="ot-muted">Riot recommendation · Patch {skills.patch}{skills.patch !== build.patch && ' · Different patch'}</p>
        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1">
          <span>First levels: <strong>{skills.first.join(' → ') || 'Unavailable'}</strong></span>
          <span>Max first: <strong>{skills.max.join(' → ') || 'Unavailable'}</strong></span>
        </div>
      </> : <p className="ot-muted">No skill order published.</p>}
    </Card>}
    {augments && <Card>
      <CardHeader title={`${name} augment stats`} sub={source(augments, 'augments')} />
      <p className="ot-muted">Share of {name} games with each augment. Site tiers and ranks are composite ratings within each rarity. Up to 30 per rarity.</p>
      {augments.groups.map(({ rarity, rows }) => {
        const entries = rows.map(row => <Entry row={row} key={row.name}>
          <strong>{link(row.url, row.name)}</strong>
          <span>{row.rank ? `#${row.rank}` : 'Unranked'} · {row.rate ? `${row.rate} appearance` : 'Rate unavailable'}</span>
        </Entry>);
        return <section key={rarity} className="mt-4">
          <h3 className="capitalize font-semibold text-[color:var(--ot-gold)]">{rarity}</h3>
          {!rows.length && <p className="ot-muted">No data published.</p>}
          <ul>{entries.slice(0, 3)}</ul>
          {rows.length > 3 && <details>
            <summary className="cursor-pointer underline">Show {rows.length - 3} more {rarity} augments</summary>
            <ul>{entries.slice(3)}</ul>
          </details>}
        </section>;
      })}
    </Card>}
    {combos && <Card>
      <CardHeader title={`${name} augment combos`} sub={source(combos, 'combos')} />
      <p className="ot-muted">{combos.rows.length ? 'Editorial tiers and notes from arammayhem.com.' : 'No editorial combos published.'}</p>
      <ul>{combos.rows.map((row, i) => <Entry key={i} row={row}>
        <strong>{link(row.url, `${name} + ${row.names.join(' + ')}`)}</strong>
      </Entry>)}</ul>
    </Card>}
  </div>;
}
