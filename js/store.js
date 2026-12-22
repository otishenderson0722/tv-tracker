// Everything the person saves, kept in this phone's browser storage.
const KEY = 'tvtracker.v1', TMDB = 'tvtracker.tmdbkey';
const blank = () => ({ version: 1, region: 'US', titles: {}, votes: {}, taste: { seeds: [], genres: [], done: false } });
const isObj = x => x && typeof x === 'object' && !Array.isArray(x);

// Accept only the shapes the app writes, so a wrong or damaged backup can't break it.
export function clean(raw) {
  if (!isObj(raw) || raw.version !== 1 || !isObj(raw.titles)) return null;
  const out = blank();
  if (/^[A-Z]{2}$/.test(raw.region)) out.region = raw.region;
  const ok = x => isObj(x) && Number.isInteger(x.id) && (x.type === 'tv' || x.type === 'movie') && typeof x.title === 'string';
  const base = x => ({ ...x, genres: Array.isArray(x.genres) ? x.genres.filter(g => typeof g === 'string') : [] });
  for (const t of Object.values(raw.titles)) if (ok(t)) {
    const c = base(t);
    if (t.type === 'tv') {
      c.w = {};
      if (isObj(t.w)) for (const [s, eps] of Object.entries(t.w)) if (/^\d+$/.test(s) && Array.isArray(eps)) c.w[s] = eps.filter(Number.isInteger);
      if (!Array.isArray(t.seasons) || !t.seasons.every(s => isObj(s) && Number.isInteger(s.n) && Array.isArray(s.eps) && s.eps.every(Array.isArray))) { delete c.seasons; c.refreshed = 0; }
    }
    out.titles[`${t.type}:${t.id}`] = c;
  }
  if (isObj(raw.votes)) for (const v of Object.values(raw.votes)) if (ok(v) && (v.v === 1 || v.v === -1)) out.votes[`${v.type}:${v.id}`] = base(v);
  if (isObj(raw.taste)) {
    if (Array.isArray(raw.taste.seeds)) out.taste.seeds = raw.taste.seeds.filter(ok).map(base);
    if (Array.isArray(raw.taste.genres)) out.taste.genres = raw.taste.genres.filter(g => typeof g === 'string');
    out.taste.done = !!raw.taste.done;
  }
  return out;
}

export let state = blank();
export function load() {
  let raw = null;
  try { raw = localStorage.getItem(KEY); } catch { return; }
  if (!raw) { state = blank(); return; }
  let parsed = null;
  try { parsed = clean(JSON.parse(raw)); } catch { /* handled below */ }
  if (!parsed) { try { localStorage.setItem(KEY + '.damaged', raw); } catch { /* nothing more to do */ } }
  state = parsed || blank();
}
export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); return true; } catch { return false; }
}
export function replace(next) { state = next; return save(); }
export const getKey = () => { try { return localStorage.getItem(TMDB) || ''; } catch { return ''; } };
export const setKey = k => localStorage.setItem(TMDB, k);
export const STORAGE_KEY = KEY;
