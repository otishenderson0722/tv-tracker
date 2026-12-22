// Talks to TMDB (themoviedb.org) and turns its answers into the app's own simple shapes.
import { getKey } from './store.js';
import { GENRES, slugs, today } from './logic.js';

export class ApiError extends Error { constructor(kind) { super(kind); this.kind = kind; } }
const memo = new Map(), HOUR = 36e5;

export async function get(path, params = {}, { signal, key = getKey(), fresh = false } = {}) {
  const u = new URL('https://api.themoviedb.org/3' + path);
  for (const [k, v] of Object.entries({ language: 'en-US', ...params })) u.searchParams.set(k, v);
  const id = u.href, hit = memo.get(id);
  if (!fresh && hit && Date.now() - hit.at < HOUR) return hit.data;
  // TMDB gives people two codes: a short key and a long token. Either works here.
  const headers = {};
  if (key.length > 40) headers.Authorization = `Bearer ${key}`; else u.searchParams.set('api_key', key);
  for (let tries = 0; ; tries++) {
    let r;
    try { r = await fetch(u, { headers, signal }); } catch (e) { if (e.name === 'AbortError') throw e; throw new ApiError('offline'); }
    if (r.status === 429 && tries < 3) { await new Promise(ok => setTimeout(ok, 1000 * (tries + 1))); continue; }
    if (r.status === 401) throw new ApiError('key');
    if (r.status === 404) throw new ApiError('missing');
    if (!r.ok) throw new ApiError('server');
    const data = await r.json();
    memo.set(id, { at: Date.now(), data });
    return data;
  }
}
export const checkKey = key => get('/configuration', {}, { key, fresh: true });

const item = (r, type = r.media_type) => ({
  id: r.id, type, title: r.name || r.title || 'Untitled', date: r.first_air_date || r.release_date || '',
  poster: r.poster_path || '', rating: r.vote_average || 0, votes: r.vote_count || 0,
  genres: slugs(type, r.genre_ids || (r.genres || []).map(g => g.id)),
});

// Plan names such as "Paramount Plus Essential" all mean the same app.
const shortName = n => { const s = n.replace(/ with Ads$/i, '').trim(); return /^YouTube/i.test(s) ? s : s.replace(/ (Essential|Premium Plus|Premium|Standard|Basic)$/i, ''); };
const tidy = list => {
  const names = (list || []).map(p => shortName(p.provider_name));
  const main = names.filter(n => !/ (Amazon|Apple TV|Roku)( Premium)? Channel$/i.test(n));
  return [...new Set(main.length ? main : names)].slice(0, 3).join(', ');
};
export function where(providers, region, date) {
  const p = providers?.results?.[region] || {};
  if (p.flatrate) return tidy(p.flatrate);
  if (p.free || p.ads) return `Free on ${tidy(p.free || p.ads)}`;
  if (p.rent || p.buy) return 'Rent or buy only';
  return !date || date > today() ? 'Not out yet' : 'Not streaming right now';
}
export async function search(q, signal) {
  const d = await get('/search/multi', { query: q, include_adult: 'false' }, { signal });
  return d.results.filter(r => r.media_type === 'tv' || r.media_type === 'movie').map(r => item(r)).slice(0, 15);
}
export const whereFor = async (t, region) => where(await get(`/${t.type}/${t.id}/watch/providers`), region, t.date);

export async function find(want) {
  const year = want.year ? { [want.type === 'tv' ? 'first_air_date_year' : 'year']: want.year } : {};
  const look = async extra => (await get(`/search/${want.type}`, { query: want.title, include_adult: 'false', ...extra })).results.map(r => item(r, want.type));
  const hits = await look(year);
  return hits.length || !want.year ? hits : look({});
}

// Pass the saved seasons as `known` to skip downloading older seasons that haven't changed.
export async function details(type, id, region, { known, ...opts } = {}) {
  const d = await get(`/${type}/${id}`, { append_to_response: 'watch/providers' }, opts);
  const t = { ...item(d, type), overview: d.overview || '', where: where(d['watch/providers'], region, d.first_air_date || d.release_date), refreshed: Date.now() };
  if (type === 'movie') return { ...t, runtime: d.runtime || 0 };
  t.ended = d.status === 'Ended' || d.status === 'Canceled';
  const listed = (d.seasons || []).filter(s => s.season_number > 0), names = {};
  t.seasons = listed.slice(0, -2).flatMap(s => (known || []).filter(k => k.n === s.season_number && k.eps.length === s.episode_count));
  const have = new Set(t.seasons.map(s => s.n)), nums = listed.map(s => s.season_number).filter(n => !have.has(n));
  // TMDB allows up to 20 extras per request.
  for (let i = 0; i < nums.length; i += 20) {
    const part = nums.slice(i, i + 20), x = await get(`/tv/${id}`, { append_to_response: part.map(n => `season/${n}`).join(',') }, opts);
    for (const n of part) {
      const eps = x[`season/${n}`]?.episodes || [];
      if (!eps.length) continue;
      t.seasons.push({ n, eps: eps.map(e => [e.episode_number, e.air_date || '']) });
      for (const e of eps) names[`${n}/${e.episode_number}`] = e.name || '';
    }
  }
  t.seasons.sort((a, b) => a.n - b.n);
  return { ...t, names };
}
export const recommendations = async t => (await get(`/${t.type}/${t.id}/recommendations`)).results.map(r => item(r, r.media_type || t.type));

export async function newest(genre) {
  const g = GENRES[genre], calls = [];
  const base = { include_adult: 'false', page: 1 };
  if (g.tv) {
    const skip = ['10763', '10764', '10766', '10767'].filter(x => x !== g.tv).join(','); // news, reality, soaps, talk shows
    calls.push(get('/discover/tv', { ...base, with_genres: g.tv, without_genres: skip, sort_by: 'first_air_date.desc', 'first_air_date.lte': today(), 'vote_count.gte': 15 }).then(d => d.results.map(r => item(r, 'tv'))));
  }
  if (g.movie) calls.push(get('/discover/movie', { ...base, with_genres: g.movie, sort_by: 'primary_release_date.desc', 'primary_release_date.lte': today(), 'vote_count.gte': 40 }).then(d => d.results.map(r => item(r, 'movie'))));
  return (await Promise.all(calls)).flat();
}
export const popular = async () => (await get('/trending/tv/week')).results.map(r => item(r, 'tv')).slice(0, 12);

export async function pool(jobs, n = 5) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => { while (i < jobs.length) { const k = i++; out[k] = await jobs[k](); } }));
  return out;
}
