// Reads a Trakt data export (a ZIP, or the JSON files inside it) and turns it into this app's lists.
export async function unzip(buf) {
  const v = new DataView(buf), out = [], text = new TextDecoder();
  let end = v.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip');
  let p = v.getUint32(end + 16, true);
  for (let i = v.getUint16(end + 10, true); i > 0; i--) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('damaged zip');
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nameLen = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
    const name = text.decode(new Uint8Array(buf, p + 46, nameLen));
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    if (!/\.json$/i.test(name) || /(^|\/)(\.|__MACOSX)/.test(name)) continue;
    const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), data = new Uint8Array(buf, start, size);
    out.push({ name, text: method === 0 ? text.decode(data) : await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text() });
  }
  return out;
}

const when = x => Date.parse(x.last_watched_at || x.watched_at || '') || 0;
// files: [{ name, text }]. Entries are recognised by their contents, because file names can vary.
export function readTrakt(files) {
  const titles = {}, votes = {}, noId = new Set();
  const title = (type, m) => {
    if (!m || typeof m.title !== 'string') return null;
    const id = m.ids?.tmdb;
    if (!Number.isInteger(id)) { noId.add(`${type}:${m.title}`); return null; }
    return titles[`${type}:${id}`] ||= { id, type, title: m.title, date: m.year ? String(m.year) : '', poster: '', rating: 0, genres: [], where: '', touched: 0, refreshed: 0, ...(type === 'tv' ? { w: {} } : {}) };
  };
  const watch = (t, s, e, at) => {
    t.touched = Math.max(t.touched, at);
    if (s > 0 && Number.isInteger(s) && Number.isInteger(e)) { const a = t.w[s] ||= []; if (!a.includes(e)) a.push(e); }
  };
  for (const f of files) {
    let data; try { data = JSON.parse(f.text); } catch { continue; }
    if (!Array.isArray(data)) continue;
    const isWatchlist = /watchlist/i.test(f.name);
    for (const x of data) {
      if (!x || typeof x !== 'object') continue;
      const seen = when(x);
      if (x.rated_at && x.rating) {
        const m = x.type === 'show' ? x.show : x.type === 'movie' ? x.movie : null, type = x.type === 'show' ? 'tv' : 'movie', id = m?.ids?.tmdb;
        const v = x.rating >= 7 ? 1 : x.rating <= 4 ? -1 : 0;
        if (m && Number.isInteger(id) && v) votes[`${type}:${id}`] = { id, type, title: String(m.title), genres: [], v, at: Date.parse(x.rated_at) || 0 };
      } else if (x.movie && seen) {
        const t = title('movie', x.movie); if (t) { t.done = true; t.touched = Math.max(t.touched, seen); }
      } else if (x.show && x.episode && seen) {
        const t = title('tv', x.show); if (t) watch(t, x.episode.season, x.episode.number, seen);
      } else if (x.show && seen) {
        const t = title('tv', x.show); if (!t) continue;
        t.started = true; t.touched = Math.max(t.touched, seen);
        for (const s of x.seasons || []) for (const e of s.episodes || []) if (e.plays || when(e)) watch(t, s.number, e.number, when(e));
      } else if (isWatchlist && x.listed_at) {
        if (x.type === 'show') title('tv', x.show); else if (x.type === 'movie') title('movie', x.movie);
      }
    }
  }
  for (const t of Object.values(titles)) for (const s of Object.keys(t.w || {})) t.w[s].sort((a, b) => a - b);
  return { titles, votes, noId: [...noId].map(x => x.slice(x.indexOf(':') + 1)) };
}

// Adds to what is already saved. Nothing the person did in this app is overwritten.
export function mergeImport(state, { titles, votes }) {
  const n = { tv: 0, movie: 0 };
  for (const [k, t] of Object.entries(titles)) {
    const old = state.titles[k];
    if (!old) { state.titles[k] = { ...t, added: t.touched || Date.now() }; n[t.type]++; continue; }
    if (t.done) old.done = true;
    if (t.started) old.started = true;
    for (const [s, eps] of Object.entries(t.w || {})) (old.w ||= {})[s] = [...new Set([...(old.w[s] || []), ...eps])].sort((a, b) => a - b);
    old.touched = Math.max(old.touched || 0, t.touched);
  }
  for (const [k, v] of Object.entries(votes)) state.votes[k] ||= { ...v, genres: state.titles[k]?.genres || [] };
  return n;
}

// Reads one show or movie per line, such as "The Bear (2022) next S5E1 liked".
export function readList(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    let s = raw.replace(/[\u200b\ufeff]/g, '').replace(/^\s*[-•*]\s*/, '').trim(), m;
    if (!s) continue;
    const x = { type: 'tv' };
    for (;;) {
      if ((m = /\s+(liked|disliked)$/i.exec(s))) x.vote = m[1].toLowerCase() === 'liked' ? 1 : -1;
      else if ((m = /\s+next\s+S(\d+)\s*E(\d+)$/i.exec(s))) x.next = { s: +m[1], e: +m[2] };
      else if ((m = /\s+(movie|watched)$/i.exec(s)) && /\(\d{4}\)/.test(s)) m[1].toLowerCase() === 'movie' ? x.type = 'movie' : x.all = true;
      else break;
      s = s.slice(0, m.index);
    }
    if ((m = /\s*\((\d{4})\)$/.exec(s))) { x.year = m[1]; s = s.slice(0, m.index); }
    if (s) out.push({ ...x, title: s.trim() });
  }
  return out;
}
const plain = s => s.normalize('NFKD').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
// Prefers the same name and year, then the same name, then the database's own best guess.
export const bestMatch = (want, results) => {
  const same = results.filter(r => plain(r.title) === plain(want.title));
  return same.find(r => r.date.slice(0, 4) === want.year) || same[0] || results[0] || null;
};
// Which episodes to mark: everything out before the next one, or everything out.
export const markFrom = (eps, next, isOut) => eps.filter(x => isOut(x.d) && (!next || x.s < next.s || (x.s === next.s && x.e < next.e)));
