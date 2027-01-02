import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GuideResult, MayhemView } from '../../src/app/views/MayhemView';
import { loadGuide, type Guide } from '../../src/app/mayhem/guide';
import { prepExamples } from '../../src/app/mayhem/prep';
import bundle from '../../src/data/mayhem/bundle.json';
import champions from '../../website/public/api/v1/champions.json';
import type { Champion } from '../../src/logic/pykeLogic';

for (const champion of champions as Champion[]) {
  const options = prepExamples(champion);
  assert.ok(new Set(options.map(([, core]) => core)).size >= 2, champion.id);
  assert.ok(new Set(options.map(([, , id]) => id)).size >= 2, champion.id);
  for (const [, , id, reason] of options) {
    assert.ok(reason && bundle.augments.some(a => a.id === id && a.pickRateRank < 999), id);
  }
}

const html = renderToStaticMarkup(createElement(MayhemView, { champions: champions as Champion[] }));
for (const label of [
  'Pre-game',
  'Data: arammayhem.com',
  bundle.meta.patch,
  bundle.meta.statsDate,
  'limited sample',
  'Riot Developer Portal registration',
  'prepared but not submitted',
]) {
  assert.ok(html.includes(label), label);
}
assert.match(html, /Select a champion/);
assert.match(html, /Global augment popularity/);
assert.doesNotMatch(html, /win.?rate|overlay|score/i);
assert.doesNotMatch(html, /\b(PICK|SKIP|OCR)\b/);
const app = readFileSync('src/app/App.tsx', 'utf8');
assert.match(app, /league\.inGame\s*\?[^:]+:\s*<MayhemView champions=\{catalog\.champions\} \/>/);

const theme = readFileSync('src/app/theme.css', 'utf8');
const portraitBlock = theme.match(/\.ot-portrait\s*\{([^}]*)\}/)?.[1] ?? '';
assert.match(portraitBlock, /display:\s*inline-block/, 'selected-champion portrait sizing box');
assert.match(theme, /\.ot-mayhem \.ot-portrait img\s*\{[^}]*object-fit:\s*contain/, 'portrait image fits 40px box without distortion');
assert.match(theme, /\.ot-mayhem a,\s*\.ot-profile-about a\s*\{[^}]*color:\s*var\(--ot-text\)[^}]*text-decoration:\s*underline/, 'license and source links share accessible color and underline');

const render = (champion: Champion, guide?: Guide) =>
  renderToStaticMarkup(createElement(GuideResult, { champion, guide, retry: () => {} }));

async function verify() {
  const original = globalThis.fetch;
  const signal = new AbortController().signal;
  const catalog = champions as Champion[];
  const first = catalog[0];
  assert.match(render(first), /Loading/);
  assert.match(render(first, {}), /No data published/);
  let calls = 0;
  try {
    globalThis.fetch = async () => { throw Error('offline'); };
    for (const champion of catalog) {
      const offline = render(champion, await loadGuide(champion.id, signal));
      assert.match(offline, /Retry/);
      assert.match(offline, /CC BY 4.0/);
      assert.equal(offline.match(/<h2\b/g)?.length, 1);
      assert.equal(offline.match(/<h4\b/g)?.length, 2);
      assert.equal(offline.match(/Global popularity /g)?.length, 2);
      assert.doesNotMatch(offline, /win.?rate|score|overlay/i);
    }

    // Synthetic fixtures reproduce the public MCP shapes without shipping remote observations.
    globalThis.fetch = async (url, init) => {
      calls++;
      assert.equal(url, 'https://arammayhem.com/mcp');
      assert.equal(init?.cache, 'no-store');
      assert.equal(init?.method, 'POST');
      const { params: { name, arguments: args } } = JSON.parse(String(init?.body));
      if (name !== 'get_champion_build') assert.equal(args.limit, 30);
      const meta = { patch: '26.24', dataDate: '2027-01-01', championId: args.champion, url: 'https://arammayhem.com/build/test/' };
      const row = { items: [{ name: `${args.champion} item` }], pickRate: '12.34%', winRate: '98.76%' };
      const data = name === 'get_champion_build' ? {
        ...meta, unchangedSince: { core: '2026-08-30' }, builds: { starting: [row], boots: [row], core: [row], late: [] },
        sixItemBuilds: [{ kinds: ['tank'], builds: [row] }], skillOrder: { patch: meta.patch, first: ['Q', 'W'], max: ['E', 'Q'] },
      } : name === 'get_champion_augments' ? {
        ...meta, augments: { prismatic: [{ name: 'Shield', tier: 'A', rank: 2, pickRate: '3.40%', description: 'Gain armor.', url: 'https://arammayhem.com/augments/shield/' }],
          gold: [{ name: 'Dash', tier: null, rank: null, pickRate: '0.00%', description: 'win rate', url: 'javascript:alert()' }], silver: [] },
      } : { ...meta, combos: [{ championId: args.champion, augmentNames: ['Shield', 'Dash'], tier: 'B', description: 'Combo note', url: 'https://arammayhem.com/combo/test/' }] };
      const result = name === 'get_champion_build' ? { content: [{ type: 'text', text: JSON.stringify(data) }] } : { structuredContent: data };
      return new Response(`event: message\r\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result })}\r\n\r\n`);
    };
    for (const champion of catalog) {
      const guide = await loadGuide(champion.id, signal);
      assert.equal(guide.error, undefined);
      assert.doesNotMatch(JSON.stringify(guide), /win.?rate|98\.76|javascript:/i);
      const page = render(champion, guide);
      const links = [...page.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)];
      assert.equal(links.length, 3);
      assert.equal(new Set(links.map(link => link[1])).size, links.length);
      assert.equal(new Set(links.map(link => link[2])).size, links.length);
      assert.doesNotMatch(page, />Source<\/a>/);
      assert.match(page, />Shield<\/a>/);
      assert.match(page, / \+ Shield \+ Dash<\/a>/);
      for (const label of [`${champion.id} item`, '12.34%', 'Six-item sets', 'Older data', '2026-08-30', 'Q → W', 'E → Q',
        'Tier A', '#2', '3.40%', 'Gain armor.', 'Unrated', '0.00%', 'Shield + Dash', 'Combo note', 'No items listed.', 'arammayhem.com/build/test/']) {
        assert.ok(page.includes(label), `${champion.id}: ${label}`);
      }
      assert.doesNotMatch(page, /win.?rate|98\.76|score|Role templates|overlay/i);
      assert.doesNotMatch(page, /\b(PICK|SKIP|OCR)\b/);
      assert.equal(await loadGuide(champion.id, signal), guide);
    }
    assert.equal(calls, catalog.length * 3);
    const valid = globalThis.fetch;
    globalThis.fetch = (url, init) => String(init?.body).includes('get_champion_build')
      ? Promise.resolve(new Response('invalid')) : valid(url, init);
    const partial = render(first, await loadGuide('Partial', signal));
    assert.match(partial, /Unavailable: builds and skills/);
    assert.match(partial, /Shield \+ Dash/);
    assert.doesNotMatch(partial, /Role templates/);
    globalThis.fetch = async () => new Response('{"id":1,"result":{"isError":true}}');
    assert.ok((await loadGuide('Unknown', signal)).error);
    globalThis.fetch = async () => new Response('', { status: 429 });
    assert.match((await loadGuide('Limited', signal)).error ?? '', /one minute/);
  } finally {
    globalThis.fetch = original;
  }
  console.log(`Mayhem prep: ${catalog.length} champions, MCP projection, caching, UI and offline fallback verified`);
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
