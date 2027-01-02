const endpoint = 'https://arammayhem.com/mcp';
const stages = ['starting', 'boots', 'core', 'late'] as const;
const rarities = ['prismatic', 'gold', 'silver'] as const;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid response');
  return value as Record<string, unknown>;
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw Error('Expected list');
  return value;
}

function displayable(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && !/win[\s_-]*rate|\bWR\b/i.test(value) && !/\b(PICK|SKIP)\b/.test(value);
}

function text(value: unknown) {
  if (!displayable(value)) throw Error('Invalid guide text');
  return value;
}

function rate(value: unknown) {
  return typeof value === 'string' && /^\d+(\.\d+)?%$/.test(value) && parseFloat(value) <= 100 ? value : null;
}

function link(value: unknown) {
  return typeof value === 'string' && /^https:\/\/arammayhem\.com\/[a-z0-9_/-]*$/i.test(value) ? value : undefined;
}

function meta(data: Record<string, unknown>) {
  return { patch: text(data.patch), date: text(data.dataDate), url: link(data.url) };
}

function builds(value: unknown) {
  return list(value).map(record).map(row => ({
    rate: rate(row.pickRate), items: list(row.items).map(item => text(record(item).name)),
  }));
}

function build(data: Record<string, unknown>) {
  const order = data.skillOrder ? record(data.skillOrder) : null;
  const dates = record(data.unchangedSince ?? {});
  return {
    ...meta(data),
    stages: stages.map(stage => ({
      stage, since: dates[stage] ? text(dates[stage]) : null,
      options: builds(record(data.builds)[stage] ?? []),
    })),
    sets: list(data.sixItemBuilds ?? []).map(record).map(group => ({
      kinds: list(group.kinds).map(text), options: builds(group.builds),
    })),
    skills: order ? {
      patch: text(order.patch), first: list(order.first).map(text), max: list(order.max).map(text),
    } : null,
  };
}

function details(row: Record<string, unknown>) {
  return {
    tier: row.tier ? text(row.tier) : null, url: link(row.url),
    description: displayable(row.description) ? row.description : '',
  };
}

function augments(data: Record<string, unknown>) {
  const groups = record(data.augments);
  return {
    ...meta(data),
    groups: rarities.map(rarity => ({
      rarity,
      rows: list(groups[rarity] ?? []).map(record).map(row => ({
        ...details(row), name: text(row.name), rate: rate(row.pickRate),
        rank: typeof row.rank === 'number' && Number.isInteger(row.rank) && row.rank > 0 ? row.rank : null,
      })),
    })),
  };
}

function combos(data: Record<string, unknown>, champion: string) {
  return {
    ...meta(data),
    rows: list(data.combos).map(record).map(row => {
      if (row.championId !== champion) throw Error('Wrong champion');
      return { ...details(row), names: list(row.augmentNames).map(text) };
    }),
  };
}

function payload(body: string) {
  for (const event of body.trim().split(/\r?\n\r?\n/)) {
    const json = event.startsWith('{') ? event : event.split(/\r?\n/)
      .filter(line => line.startsWith('data:')).map(line => line.slice(5)).join('\n');
    if (!json) continue;
    const message = record(JSON.parse(json));
    if (message.id !== 1) continue;
    if (message.error) throw Error('Source error');
    const result = record(message.result);
    if (result.isError) throw Error('No public result');
    const raw = result.structuredContent ?? JSON.parse(String(record(list(result.content)[0]).text));
    return record(raw);
  }
  throw Error('Missing response');
}

let retryAfter = 0;
async function request(name: string, champion: string, signal: AbortSignal) {
  const args = name === 'get_champion_build' ? { champion } : { champion, limit: 30 };
  const response = await fetch(endpoint, {
    method: 'POST', signal, cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  if (response.status === 429) retryAfter = Date.now() + 60_000;
  if (!response.ok) throw Error('Request failed');
  const data = payload(await response.text());
  if (name !== 'get_top_combos' && data.championId !== champion) throw Error('Wrong champion');
  return data;
}

export type Guide = {
  build?: ReturnType<typeof build>;
  augments?: ReturnType<typeof augments>;
  combos?: ReturnType<typeof combos>;
  error?: string;
};
const cache = new Map<string, { expires: number; guide: Guide }>();
const limited = 'Request limit reached. Wait one minute before retrying.';

export function hasChampionData({ build, augments, combos }: Guide) {
  return !!(build?.stages.some(stage => stage.options.length) || build?.sets.some(set => set.options.length)
    || build?.skills || augments?.groups.some(group => group.rows.length) || combos?.rows.length);
}

export async function loadGuide(champion: string, cancel: AbortSignal): Promise<Guide> {
  for (const [id, entry] of cache) if (entry.expires <= Date.now()) cache.delete(id);
  const cached = cache.get(champion);
  if (cached) return cached.guide;
  if (retryAfter > Date.now()) return { error: limited };
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(8000)]);
  const [items, stats, pairs] = await Promise.allSettled([
    request('get_champion_build', champion, signal).then(build),
    request('get_champion_augments', champion, signal).then(augments),
    request('get_top_combos', champion, signal).then(data => combos(data, champion)),
  ]);
  const guide: Guide = {
    build: items.status === 'fulfilled' ? items.value : undefined,
    augments: stats.status === 'fulfilled' ? stats.value : undefined,
    combos: pairs.status === 'fulfilled' ? pairs.value : undefined,
  };
  if (!guide.build || !guide.augments || !guide.combos) {
    const missing = [!guide.build && 'builds and skills', !guide.augments && 'augment stats', !guide.combos && 'combos'].filter(Boolean);
    guide.error = retryAfter > Date.now() ? limited : signal.aborted ? 'Request timed out.' : `Unavailable: ${missing.join(', ')}.`;
  } else if (!cancel.aborted && hasChampionData(guide)) {
    cache.set(champion, { guide, expires: Date.now() + 300_000 });
  }
  return guide;
}
