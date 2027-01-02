import { useEffect, useState } from 'react';
import type { Champion } from '../../logic/pykeLogic';
import type { LeagueMode } from '../../logic/mayhem/mode';
import type { MayhemAugment } from '../../logic/mayhem/types';
import bundle from '../../data/mayhem/bundle.json';
import { RiotRegistrationNotice } from '../../components/RiotNotices';
import { ModeReference } from '../mayhem/ModeReference';
import { prepExamples } from '../mayhem/prep';
import { editorialFit } from '../../logic/mayhem/score';
import { ChampionGuide } from '../mayhem/ChampionGuide';
import { hasChampionData, loadGuide, type Guide } from '../mayhem/guide';
import { Badge, Card, CardHeader, Portrait } from '../ui';

const augments = bundle.augments as MayhemAugment[];
export function MayhemView({ champions }: { champions: Champion[] }) {
  const [mode, setMode] = useState<LeagueMode>();
  const [championId, setChampionId] = useState('');
  const champion = champions.find(c => c.id === championId);

  return (
    <div className="ot-page ot-mayhem">
      <div className="ot-page-header">
        <div>
          <h1 className="ot-page-title ot-orn-title">Mayhem &amp; special modes</h1>
          <p className="ot-page-sub">{mode ? 'Special modes reference' : 'Pre-game guide · Builds, skill order, augments and combos'}</p>
        </div>
        <button className="ot-btn ot-btn-ghost" type="button" onClick={() => setMode(mode ? undefined : 'KIWI')}>
          {mode ? 'Mayhem guide' : 'Mode reference'}
        </button>
      </div>
      {mode ? <ModeReference mode={mode} onChange={setMode} /> : <>
        <Card>
          <div className="grid gap-4 md:grid-cols-2 items-center">
            <div className="flex items-center gap-3 min-w-0">
              {champion && <Portrait champion={champion} size={40} className="shrink-0" />}
              <label className="min-w-0 flex-1 text-sm">
                ARAM: Mayhem champion
                <select className="ot-input w-full mt-1" disabled={!champions.length} value={championId} onChange={e => setChampionId(e.target.value)}>
                  <option value="">{champions.length ? 'Select a champion' : 'Champion catalog unavailable'}</option>
                  {champions.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
            </div>
            <div className="text-xs ot-muted">
              <p>Selecting a champion sends its ID to arammayhem.com. Stats cover a limited sample of matches.</p>
              <div className="mt-1"><RiotRegistrationNotice /></div>
            </div>
          </div>
        </Card>
        {champion ? <SelectedGuide key={champion.id} champion={champion} /> : <GlobalData />}
      </>}
    </div>
  );
}

function SelectedGuide({ champion }: { champion: Champion }) {
  const [guide, setGuide] = useState<Guide>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const data = await loadGuide(champion.id, controller.signal);
      if (!controller.signal.aborted) setGuide(data);
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [champion.id, attempt]);
  return <GuideResult champion={champion} guide={guide} retry={() => {
    setGuide(undefined);
    setAttempt(n => n + 1);
  }} />;
}

export function GuideResult({ champion, guide, retry }: { champion: Champion; guide?: Guide; retry: () => void }) {
  if (!guide) return <p className="my-4 ot-muted" role="status">Loading {champion.name} guide…</p>;
  const empty = !hasChampionData(guide);
  return <div className="mt-4 space-y-3">
    {(guide.error || empty) && <div className="flex items-center gap-3">
      <p role="status">{guide.error && typeof navigator !== 'undefined' && navigator.onLine === false
        ? 'Offline. Reconnect to load champion data.' : guide.error || `No data published for ${champion.name}.`}</p>
      <button className="ot-btn ot-btn-ghost" type="button" onClick={retry}>Retry</button>
    </div>}
    {!empty && <ChampionGuide name={champion.name} guide={guide} />}
    {(empty || !guide.augments?.groups.some(group => group.rows.length)) && <GlobalData champion={empty ? champion : undefined} />}
  </div>;
}

function GlobalData({ champion }: { champion?: Champion }) {
  return <Card className="mt-4">
    <CardHeader title="Global augment popularity" sub="Bundled snapshot · All champions · Source scale is 10× event share, separate from champion appearance rates." />
    <div className="flex flex-wrap gap-x-2 text-xs ot-muted">
      <a href="https://arammayhem.com/data/" target="_blank" rel="noreferrer">
        Data: arammayhem.com
      </a>
      <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>
      <span className="shrink-0">Patch {bundle.meta.patch}</span>
      <span className="shrink-0">Stats {bundle.meta.statsDate}</span>
    </div>
    <div className="grid gap-3 md:grid-cols-3 mt-3 text-sm">
      {['prismatic', 'gold', 'silver'].map(rarity => <div key={rarity}>
        <h3 className="capitalize font-semibold">{rarity}</h3>
        {augments.filter(a => a.rarity === rarity && !a.legacy && a.pickRateRank < 999).slice(0, 3).map(a =>
          <div className="flex gap-2 justify-between" key={a.id}><span>{a.name}</span><span className="ot-muted">{a.pickRate}%</span></div>)}
      </div>)}
    </div>
    {champion && <>
      <h3 className="mt-4 font-semibold">Editorial examples by playstyle · Role templates</h3>
      <div className="grid gap-4 lg:grid-cols-2 my-4">
        {prepExamples(champion).map(([title, core, id, reason]) => {
          const augment = augments.find(a => a.id === id && !a.legacy);
          const note = augment && editorialFit(champion, augment);
          return (
            <Card key={title}>
              <h4 className="ot-card-title">{title}</h4>
              <p className="mt-1 mb-3 text-sm ot-muted">{core}</p>
              {augment && <div className="flex flex-wrap items-center gap-2 mb-2 text-sm">
                <strong className="min-w-0 truncate" title={augment.name}>{augment.name}</strong>
                <span className="shrink-0"><Badge tone="muted">{augment.rarity}</Badge></span>
                {augment.pickRateRank < 999 && <span className="shrink-0 ot-muted">Global popularity {augment.pickRate}%</span>}
              </div>}
              <p className="text-sm ot-muted">{note?.rationale ?? reason}</p>
            </Card>
          );
        })}
      </div>
    </>}
  </Card>;
}
