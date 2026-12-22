// Pure rules: what is next, what is airing, and how picks are ranked. No screen or network code.
export const GENRES = {
  scifi: { name: 'Sci-fi & fantasy', tv: '10765', movie: '878|14' },
  mystery: { name: 'Mystery', tv: '9648', movie: '9648' },
  comedy: { name: 'Comedy', tv: '35', movie: '35' },
  drama: { name: 'Drama', tv: '18', movie: '18' },
  crime: { name: 'Crime', tv: '80', movie: '80' },
  horror: { name: 'Horror', movie: '27' },
  thriller: { name: 'Thriller', movie: '53' },
  action: { name: 'Action & adventure', tv: '10759', movie: '28|12' },
  romance: { name: 'Romance', movie: '10749' },
  animation: { name: 'Animation', tv: '16', movie: '16' },
  family: { name: 'Family', tv: '10751', movie: '10751' },
  documentary: { name: 'Documentary', tv: '99', movie: '99' },
  reality: { name: 'Reality', tv: '10764' },
  war: { name: 'War', tv: '10768', movie: '10752' },
  western: { name: 'Western', tv: '37', movie: '37' },
};
export const slugs = (type, ids) => Object.keys(GENRES).filter(g => (GENRES[g][type] || '').split('|').some(i => i && ids.includes(+i)));
export const keyOf = t => `${t.type}:${t.id}`;
export const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const today = () => iso(new Date());
export const plusDays = (day, n) => { const [y, m, d] = day.split('-').map(Number); return iso(new Date(y, m - 1, d + n)); };
export const aired = (d, now = today()) => !!d && d <= now;

export const episodes = t => (t.seasons || []).flatMap(s => s.eps.map(([e, d]) => ({ s: s.n, e, d })));
export const isWatched = (t, s, e) => !!t.w?.[s]?.includes(e);
export const hasWatched = t => Object.values(t.w || {}).some(a => a.length);
export function setWatched(t, s, e, on) {
  const set = new Set((t.w ||= {})[s] || []);
  on ? set.add(e) : set.delete(e);
  if (set.size) t.w[s] = [...set].sort((a, b) => a - b); else delete t.w[s];
}
// The next episode is the one after the furthest one watched, so a skipped episode doesn't pull you back.
export function nextEp(t) {
  const eps = episodes(t);
  return eps[eps.findLastIndex(x => isWatched(t, x.s, x.e)) + 1] || null;
}
export function category(t) {
  if (t.type === 'movie') return t.done ? 'watched' : 'towatch';
  if (!t.started && !hasWatched(t)) return 'towatch';
  return t.seasons?.length && t.ended && !nextEp(t) ? 'watched' : 'watching';
}
export function progress(t, now = today()) {
  const eps = episodes(t).filter(x => aired(x.d, now));
  return eps.length ? eps.filter(x => isWatched(t, x.s, x.e)).length / eps.length : 0;
}
export function upNext(titles, now = today()) {
  return Object.values(titles).filter(t => t.type === 'tv' && category(t) === 'watching')
    .map(t => ({ t, ep: nextEp(t) })).filter(x => x.ep && aired(x.ep.d, now))
    .sort((a, b) => (b.t.touched || 0) - (a.t.touched || 0));
}
export function thisWeek(titles, now = today()) {
  const end = plusDays(now, 6), inWeek = d => d && d >= now && d <= end, out = [];
  const shown = new Set(upNext(titles, now).map(x => `${keyOf(x.t)}/${x.ep.s}/${x.ep.e}`));
  for (const t of Object.values(titles)) {
    if (t.type === 'movie') { if (!t.done && inWeek(t.date)) out.push({ t, d: t.date }); continue; }
    const eps = episodes(t).filter(x => inWeek(x.d) && !isWatched(t, x.s, x.e) && !shown.has(`${keyOf(t)}/${x.s}/${x.e}`));
    if (!eps.length) continue;
    const d = eps.map(x => x.d).sort()[0], same = eps.filter(x => x.d === d);
    out.push({ t, d, ep: same[0], count: same.length });
  }
  return out.sort((a, b) => a.d.localeCompare(b.d));
}

// Titles the picks grow from. Thumbs up and quick-start favourites count most; finished titles count a little.
export function seedsFrom(state) {
  const m = new Map();
  for (const t of Object.values(state.titles)) if (category(t) === 'watched') m.set(keyOf(t), { ...t, weight: 1, verb: 'watched', at: t.touched || 0 });
  for (const t of state.taste.seeds) m.set(keyOf(t), { ...t, weight: 3, verb: 'liked', at: 0 });
  const down = [];
  for (const [k, v] of Object.entries(state.votes)) {
    if (v.v === 1) m.set(k, { ...v, weight: 3, verb: 'liked' });
    else { m.delete(k); down.push(v); }
  }
  const newest = (a, b) => b.weight - a.weight || (b.at || 0) - (a.at || 0);
  return { up: [...m.values()].sort(newest).slice(0, 12), down: down.sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 6) };
}
export function affinity(state) {
  const a = {}, add = (gs, n) => gs.forEach(g => { a[g] = (a[g] || 0) + n; });
  add(state.taste.genres, 2);
  state.taste.seeds.forEach(s => add(s.genres, 1));
  Object.values(state.votes).forEach(v => add(v.genres, v.v));
  return a;
}
export function rank({ upRecs, downRecs, genreRows, state }) {
  const aff = affinity(state), max = Math.max(1, ...Object.values(aff).map(Math.abs)), c = new Map();
  const seen = k => state.titles[k] || state.votes[k] || state.taste.seeds.some(s => keyOf(s) === k);
  const get = item => {
    const k = keyOf(item);
    if (!c.has(k)) c.set(k, { item, score: 0, best: 0, why: '' });
    return c.get(k);
  };
  for (const { seed, items } of upRecs) items.forEach((item, i) => {
    if (seen(keyOf(item))) return;
    const x = get(item), pts = seed.weight * (1 - i / 25);
    x.score += pts;
    if (pts > x.best) { x.best = pts; x.why = `Because you ${seed.verb} ${seed.title}`; }
  });
  for (const { genre, items } of genreRows) for (const item of items) if (!seen(keyOf(item))) {
    const x = get(item);
    x.why ||= `Because you like ${GENRES[genre].name.toLowerCase()}`;
  }
  for (const { items } of downRecs) items.forEach((item, i) => { const x = c.get(keyOf(item)); if (x) x.score -= 2 * (1 - i / 25); });
  for (const x of c.values()) {
    const g = x.item.genres;
    if (g.length) x.score += 1.5 * g.reduce((n, k) => n + (aff[k] || 0) / max, 0) / g.length;
    if (x.item.votes >= 50) x.score += (x.item.rating - 6.5) * 0.3;
  }
  const top = [...c.values()].sort((a, b) => b.score - a.score).slice(0, 20);
  const rows = genreRows.map(({ genre, items }) => ({
    genre, items: items.filter(i => !seen(keyOf(i))).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20)
      .map(item => ({ item, why: c.get(keyOf(item)).best ? c.get(keyOf(item)).why : `Because you follow ${GENRES[genre].name.toLowerCase()}` })),
  }));
  return { top, rows };
}
