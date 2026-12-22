import * as store from './store.js';
import * as api from './api.js';
import { unzip, readTrakt, mergeImport, readList, bestMatch, markFrom } from './importer.js';
import { GENRES, keyOf, today, plusDays, aired, episodes, isWatched, hasWatched, setWatched, nextEp, category, progress, upNext, thisWeek, seedsFrom, rank } from './logic.js';

const $ = s => document.querySelector(s), view = $('#view'), nav = $('#nav'), sheetEl = $('#sheet'), toastEl = $('#toast');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const S = () => store.state;
const REGIONS = { US: 'United States', AU: 'Australia', CA: 'Canada', DE: 'Germany', ES: 'Spain', FR: 'France', GB: 'United Kingdom', IE: 'Ireland', IN: 'India', IT: 'Italy', MX: 'Mexico', NZ: 'New Zealand' };
const ICON = {
  check: '<path d="M5 13l4 4L19 7"/>', plus: '<path d="M12 5v14M5 12h14"/>', up: '<path d="M7 11l4-8c2 0 3 1 2.500 3L13 9h6l-2 11H7zM3 11h4v9H3z"/>',
  tv: '<path d="M3 6h18v12H3zM8 21h8"/>', search: '<circle cx="11" cy="11" r="6"/><path d="M16 16l5 5"/>', heart: '<path d="M12 20C2 13 4 5 9 5c2 0 3 2 3 2s1-2 3-2c5 0 7 8-3 15z"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.1M3 12h.1M3 18h.1"/>', back: '<path d="M15 5l-7 7 7 7"/>',
};
const icon = n => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;
const poster = (t, size = 'w185') => `<span class="po" aria-hidden="true"><span>${esc(t.title)}</span>${/^\/[\w.-]+$/.test(t.poster || '') ? `<img src="https://image.tmdb.org/t/p/${size}${t.poster}" alt="" loading="lazy">` : ''}</span>`;
const act = (name, data = {}) => `data-act="${name}"` + Object.entries(data).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');
const openBtn = (t, inner) => `<button class="open" ${act('open', { k: keyOf(t) })}>${poster(t)}<span class="g"><b>${esc(t.title)}</b>${inner}</span></button>`;
const epName = e => `Season ${e.s}, episode ${e.e}`;
const year = t => (t.date || '').slice(0, 4);
const rated = t => t.rating ? `Rated ${t.rating.toFixed(1)} out of 10` : 'No rating yet';
const dayName = d => {
  if (d === today()) return 'today';
  if (d === plusDays(today(), 1)) return 'tomorrow';
  const [y, m, n] = d.split('-').map(Number), soon = d > today() && d <= plusDays(today(), 6);
  return new Date(y, m - 1, n).toLocaleDateString('en-US', soon ? { weekday: 'long' } : { month: 'short', day: 'numeric', year: 'numeric' });
};
const ERR = {
  offline: "Can't reach the show database. Check your internet connection.", key: "Your TMDB key isn't being accepted. You can paste it again in Settings.",
  missing: "The show database doesn't have this title any more.", server: 'The show database is having trouble. Try again in a minute.',
};
const errText = e => ERR[e.kind] || 'Something went wrong. Please try again.';
const errBox = e => `<p>${esc(errText(e))}</p><button class="btn" ${e.kind === 'key' ? act('go', { to: 'settings' }) : act('retry')}>${e.kind === 'key' ? 'Open Settings' : 'Try again'}</button>`;

// ---------- small helpers for messages ----------
let toastTimer, undoFn, toastAt = 0;
function toast(msg, undo) {
  undoFn = undo; toastAt = Date.now();
  toastEl.innerHTML = `<span>${esc(msg)}</span>${undo ? `<button ${act('undo')}>Undo</button>` : ''}`;
  toastEl.classList.add('on'); clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('on'), 6000);
}
function ask(title, text, buttons) {
  return new Promise(done => {
    sheetEl.innerHTML = `<h2>${esc(title)}</h2><p>${esc(text)}</p>` + buttons.map((b, i) => `<button class="btn ${i ? '' : 'hot'}" value="${i}">${esc(b)}</button>`).join('');
    sheetEl.onclick = e => { const b = e.target.closest('button'); if (b) sheetEl.close(b.value); };
    sheetEl.onclose = () => done(sheetEl.returnValue === '' ? -1 : +sheetEl.returnValue);
    sheetEl.returnValue = ''; sheetEl.showModal();
  });
}
function save() { if (!store.save()) toast("Your phone wouldn't save that. Its storage may be full."); }

// ---------- changes to the lists ----------
const slim = ({ names, ...t }) => t;
function mergeDetails(d) {
  const old = S().titles[keyOf(d)];
  if (old) Object.assign(old, slim(d));
  const v = S().votes[keyOf(d)];
  if (v && !v.genres.length) v.genres = d.genres; // imported ratings arrive without genres
}
async function add(item) {
  const k = keyOf(item);
  if (S().titles[k]) return;
  S().titles[k] = { ...slim(item), added: Date.now(), touched: 0, ...(item.type === 'tv' ? { w: item.w || {} } : {}) };
  save();
  toast(`Added ${item.title}`, () => { delete S().titles[k]; });
  if (item.type === 'tv' && !item.seasons || !item.where) await refresh(S().titles[k]);
}
const refresh = async t => { try { mergeDetails(await api.details(t.type, t.id, S().region, { fresh: true, known: t.seasons })); save(); } catch { /* keep what we have; it tries again next time */ } };
let refreshing = false, again = false;
async function refreshAll(force) {
  if (!store.getKey()) return;
  if (refreshing) { again = true; return; }
  refreshing = true; again = false;
  const H = 36e5, stale = Object.values(S().titles).filter(t => force || Date.now() - (t.refreshed || 0) > (category(t) === 'watched' ? 168 : 12) * H);
  await api.pool(stale.map(t => () => refresh(t)));
  refreshing = false;
  if (again) refreshAll();
  if (stale.length && ['up', 'list'].includes(route().name)) render(true);
}
const snapshot = t => { const k = keyOf(t), old = structuredClone(t); return () => { S().titles[k] = old; }; };
async function finished(t) {
  if (category(t) !== 'watched' || S().votes[keyOf(t)]) return;
  const a = await ask(`Did you like ${t.title}?`, 'Your answer makes your picks better.', ['Yes, I liked it', 'Not for me', 'Skip']);
  if (a === 0 || a === 1) { vote(t, a ? -1 : 1); render(true); }
}
function vote(t, v) {
  const k = keyOf(t);
  if (S().votes[k]?.v === v) delete S().votes[k];
  else S().votes[k] = { id: t.id, type: t.type, title: t.title, genres: t.genres, v, at: Date.now() };
  save();
}

// ---------- screens ----------
const route = () => { const [name = 'up', a, b] = location.hash.replace(/^#\/?/, '').split('/'); return { name: name || 'up', type: a, id: +b }; };
const go = to => { location.hash = '#/' + to; };
let token = 0, current = {}, listTab = 'watching', query = '', found = [], searchCtl, scrolls = {}, lastHash = null, detail = null, season = null;
const TABS = [['up', 'tv', 'Up next'], ['search', 'search', 'Search'], ['foryou', 'heart', 'For you'], ['list', 'list', 'My list']];

const isIphone = /iPhone|iPad|iPod/.test(navigator.userAgent), installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
let skipInstall = false;

function render(keep) {
  const my = ++token, r = route(), pos = scrollY;
  const needKey = !store.getKey();
  if (needKey && r.name !== 'settings') {
    nav.hidden = true;
    isIphone && !installed && !skipInstall ? installScreen() : keyScreen();
    return;
  }
  nav.hidden = false;
  const tab = r.name === 't' ? current.tab : r.name === 'start' ? 'foryou' : ['settings', 'paste'].includes(r.name) ? 'list' : r.name;
  nav.innerHTML = TABS.map(([h, i, l]) => `<a href="#/${h}" ${h === tab ? 'aria-current="page"' : ''}>${icon(i)}${l}</a>`).join('');
  current.tab = tab || 'up';
  (screens[r.name] || screens.up)(() => my === token, r, keep);
  scrollTo(0, keep ? pos : scrolls[location.hash] || 0);
}
function installScreen() {
  view.innerHTML = `<h1>Put this on your home screen first</h1><p>That way it opens like a normal app, and your lists are saved in the right place.</p>
  <ol><li>Tap the <b>Share</b> button in Safari. It's a square with an arrow pointing up. If you don't see it, tap the <b>three dots</b> first.</li><li>Scroll down and tap <b>Add to Home Screen</b>. You may need to tap <b>View More</b> to find it.</li><li>Tap <b>Add</b>.</li><li>Go to your home screen and open <b>TV Tracker</b> from there.</li></ol>
  <button class="btn" ${act('skipInstall')}>Use it in the browser instead</button>`;
}
const keyForm = () => `<form id="keyform"><label for="tmdb">Your TMDB key</label><input class="in" id="tmdb" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Paste it here"><p id="keymsg" role="alert"></p><button class="btn hot">Save my key</button></form>`;
function keyScreen() {
  view.innerHTML = `<h1>Welcome</h1><p>Paste your free TMDB key to get started. You only do this once, and it stays on this phone.</p>${keyForm()}<p class="mut">Need the key? Open the TMDB key page, then copy the code called "API Key".</p><a class="btn" href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">Open the TMDB key page</a>`;
}

const screens = {
  up() {
    const next = upNext(S().titles), week = thisWeek(S().titles), any = Object.keys(S().titles).length;
    view.innerHTML = '<h1>Up next</h1>' + (next.map(({ t, ep }) => `<div class="r">${openBtn(t, `${epName(ep)}<br>${esc(t.where)}`)}
      <button class="c" aria-label="Mark ${esc(t.title)}, ${epName(ep)}, as watched" ${act('watchNext', { k: keyOf(t) })}>${icon('check')}</button></div>`).join('')
      || (any ? `<p>You're all caught up.</p><p class="mut">To start a new show, open My list, then To watch, and tap Start.</p><button class="btn" ${act('go', { to: 'list' })}>Open My list</button>`
        : `<p>Nothing here yet. Add a show you're watching to begin.</p><button class="btn hot" ${act('go', { to: 'search' })}>Find a show</button>`))
      + (week.length ? '<h2>New this week</h2>' + week.map(({ t, d, ep, count }) => `<div class="r">${openBtn(t, `${ep ? (count > 1 ? `${count} new episodes ` : `${epName(ep)}, `) : 'Movie out '}${dayName(d)}<br>${esc(t.where)}`)}</div>`).join('') : '');
  },

  search() {
    view.innerHTML = `<h1>Search</h1><input class="in" id="q" type="search" enterkeyhint="search" autocomplete="off" autocorrect="off" aria-label="Search shows and movies" placeholder="Type a show or movie" value="${esc(query)}"><div id="found"></div>`;
    drawFound();
  },

  async foryou(live) {
    if (!S().taste.done) { go('start'); return; }
    view.innerHTML = '<h1>For you</h1><p class="mut">Finding your picks...</p>';
    try {
      const { up, down } = seedsFrom(S()), soft = p => p.catch(e => { if (e.kind === 'missing') return []; throw e; });
      const [upRecs, downRecs, genreRows] = await Promise.all([
        api.pool(up.map(seed => async () => ({ seed, items: await soft(api.recommendations(seed)) }))),
        api.pool(down.map(seed => async () => ({ items: await soft(api.recommendations(seed)) }))),
        api.pool(S().taste.genres.filter(g => GENRES[g]).map(genre => async () => ({ genre, items: await api.newest(genre) })), 3),
      ]);
      if (!live()) return;
      const { top, rows } = rank({ upRecs, downRecs, genreRows, state: S() });
      const row = items => `<div class="row">${items.map(({ item: t, why }) => `<button ${act('open', { k: keyOf(t) })}>${poster(t, 'w342')}<b>${esc(t.title)}</b>${esc(why)}</button>`).join('')}</div>`;
      view.innerHTML = '<h1>For you</h1>' + (top.length ? '<h2>Top picks</h2>' + row(top) : '<p>No picks yet. Choose a few more favorites below.</p>')
        + rows.filter(r => r.items.length).map(r => `<h2>New in ${esc(GENRES[r.genre].name.toLowerCase())}</h2>${row(r.items)}`).join('')
        + `<h2></h2><button class="btn" ${act('go', { to: 'start' })}>Change my favorites</button>`;
      scrollTo(0, scrolls[location.hash] || 0);
    } catch (e) { if (live()) view.innerHTML = '<h1>For you</h1>' + errBox(e); }
  },

  async start(live) {
    view.innerHTML = `<h1>What do you love?</h1><h2>Pick a few favorites</h2><input class="in" id="fav" type="search" autocomplete="off" autocorrect="off" aria-label="Search for a favorite" placeholder="Search for a show or movie"><div id="favs" class="row"></div>
      <h2>Pick some genres</h2><div class="chips" id="genres">${Object.entries(GENRES).map(([g, x]) => `<button aria-pressed="${S().taste.genres.includes(g)}" ${act('genre', { g })}>${x.name}</button>`).join('')}</div>
      <button class="btn hot" ${act('tasteDone')}>Show my picks</button>`;
    favItems = []; drawFavs();
    try { const p = await api.popular(); if (live() && !$('#fav').value) { favItems = p; drawFavs(); } } catch { /* searching still works */ }
  },

  list() {
    const all = Object.values(S().titles).sort((a, b) => Math.max(b.touched || 0, b.added || 0) - Math.max(a.touched || 0, a.added || 0));
    const items = all.filter(t => category(t) === listTab);
    const empty = { watching: "You haven't started any shows yet.", towatch: 'Nothing waiting. Search for something to add.', watched: 'Finished shows and movies will appear here.' };
    const line = t => {
      const k = keyOf(t);
      if (listTab === 'watching') { const n = nextEp(t); return openBtn(t, `${n ? (aired(n.d) ? epName(n) : `Caught up. ${n.d ? `Next one ${dayName(n.d)}` : 'Next date not set'}`) : 'All caught up'}<span class="bar"><i style="width:${Math.round(progress(t) * 100)}%"></i></span>`); }
      if (listTab === 'towatch') return openBtn(t, `${t.type === 'tv' ? 'Show' : 'Movie'}, ${year(t) || 'no date yet'}<br>${esc(t.where)}`) + (t.type === 'tv' ? `<div class="chips" style="margin:0"><button aria-pressed="true" aria-label="Start ${esc(t.title)}" ${act('startShow', { k })}>Start</button></div>`
        : `<button class="c" aria-label="Mark ${esc(t.title)} as watched" ${act('movie', { k })}>${icon('check')}</button>`);
      const v = S().votes[k]?.v;
      return openBtn(t, `${t.type === 'tv' ? 'Show' : 'Movie'}, ${year(t)}`) + `<button class="c" aria-label="Thumbs up for ${esc(t.title)}" aria-pressed="${v === 1}" ${act('vote', { k, v: 1 })}>${icon('up')}</button><button class="c dn" aria-label="Thumbs down for ${esc(t.title)}" aria-pressed="${v === -1}" ${act('vote', { k, v: -1 })}>${icon('up')}</button>`;
    };
    view.innerHTML = `<h1>My list</h1><div class="chips one">${[['watching', 'Watching'], ['towatch', 'To watch'], ['watched', 'Watched']].map(([id, l]) => `<button aria-pressed="${id === listTab}" ${act('tab', { id })}>${l}</button>`).join('')}</div>`
      + (items.map(t => `<div class="r">${line(t)}</div>`).join('') || `<p>${empty[listTab]}</p>`)
      + `<h2></h2><button class="btn" ${act('backup')}>Save a backup</button><button class="btn" ${act('go', { to: 'settings' })}>Settings</button>`;
  },

  async t(live, r, keep) {
    if (!['tv', 'movie'].includes(r.type) || !r.id) { go('up'); return; }
    const k = `${r.type}:${r.id}`;
    if (detail && keyOf(detail) === k) { drawDetail(); if (keep) return; } else {
      detail = S().titles[k] ? { ...S().titles[k] } : null; season = null;
      detail ? drawDetail() : view.innerHTML = backBtn + '<p class="mut">Loading...</p>';
    }
    try {
      const d = await api.details(r.type, r.id, S().region);
      if (S().titles[k]) { mergeDetails(d); save(); }
      if (live()) { const y = scrollY; detail = d; drawDetail(); scrollTo(0, y); }
    } catch (e) { if (live() && !detail) view.innerHTML = backBtn + errBox(e); }
  },

  paste() {
    if (pasted) { drawPasted(); return; }
    view.innerHTML = `${backBtn}<h1>Paste a list</h1><p>Press and hold in the box, then tap Paste.</p><textarea class="in" id="list" rows="7" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="Your list" placeholder="The Bear (2022) next S5E1"></textarea><button class="btn hot" ${act('readList')}>Find my shows</button>`;
  },

  settings() {
    view.innerHTML = `${backBtn}<h1>Settings</h1><h2>Backup</h2><p class="mut">A backup is a small file with your lists and thumbs. It doesn't include your key.</p><button class="btn" ${act('backup')}>Save a backup</button><button class="btn" ${act('restore')}>Bring back a backup</button><input type="file" id="file" accept=".json,application/json" hidden>
      <h2>Bring over from another app</h2><button class="btn" ${act('go', { to: 'paste' })}>Paste a list of shows</button><p class="mut">Or, if you use Trakt, choose the file you downloaded from it. It adds to your lists and doesn't erase anything.</p><button class="btn" ${act('import')}>Choose my Trakt file</button><input type="file" id="trakt" accept=".zip,.json,application/zip,application/json" multiple hidden>
      <label for="region">Show streaming apps for</label><select class="in" id="region">${Object.entries(REGIONS).map(([c, n]) => `<option value="${c}" ${c === S().region ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <h2>TMDB key</h2>${store.getKey() ? '<p class="mut">Your key is saved. Paste a new one only if you need to change it.</p>' : ''}${keyForm()}
      <h2>Credits</h2><div class="credit"><img src="icons/tmdb.svg" alt="TMDB logo"><p class="mut">This product uses the TMDB API but is not endorsed or certified by TMDB. Streaming information comes from JustWatch.</p></div>`;
  },
};
const backBtn = `<button class="back" ${act('back')}>${icon('back')}Back</button>`;

let pasted = null; // [{ want, match, pick }], where pick is next, all, none or skip
function drawPasted() {
  const n = pasted.filter(x => x.match && x.pick !== 'skip').length, lost = pasted.filter(x => !x.match);
  view.innerHTML = `${backBtn}<h1>Check your list</h1><p>Make sure these are the right shows. Tap a button to change where you are.</p>`
    + pasted.map((x, i) => {
      if (!x.match) return '';
      const opts = [...(x.want.next ? [['next', `Next: ${epName(x.want.next).toLowerCase()}`]] : []), ['none', x.match.type === 'tv' ? 'Not started' : 'Not watched'], ['all', x.match.type === 'tv' ? 'Seen it all' : 'Watched'], ['skip', "Don't add"]];
      return `<div class="r" style="display:block"><div class="open" style="margin-bottom:10px">${poster(x.match)}<span class="g"><b>${esc(x.match.title)}</b>${year(x.match) || 'No date yet'}</span></div><div class="chips" style="margin:0">${opts.map(([id, l]) => `<button style="background:var(--line)" aria-pressed="${x.pick === id}" ${act('pick', { i, id })}>${l}</button>`).join('')}</div></div>`;
    }).join('')
    + (lost.length ? `<p>I couldn't find these, so search for them yourself: ${esc(lost.map(x => x.want.title).join(', '))}</p>` : '')
    + `<button class="btn hot" ${act('addPasted')} ${n ? '' : 'disabled'}>Add ${n} to my lists</button><button class="btn" ${act('dropPasted')}>Start over</button>`;
}

function foundRow(t) {
  const on = !!S().titles[keyOf(t)];
  return `<div class="r">${openBtn(t, `${year(t) || 'No date yet'}, ${t.type === 'tv' ? 'show' : 'movie'}<br>${rated(t)}<br><span data-where="${keyOf(t)}">${esc(t.where || 'Checking where to watch...')}</span>`)}
    <button class="c" aria-pressed="${on}" aria-label="${on ? `${esc(t.title)} is on your list` : `Add ${esc(t.title)} to your list`}" ${act('add', { k: keyOf(t) })}>${icon(on ? 'check' : 'plus')}</button></div>`;
}
function drawFound(msg) {
  const box = $('#found'); if (!box) return;
  box.innerHTML = msg || found.map(foundRow).join('') || (query.trim().length > 1 ? '<p>No matches. Check the spelling, or try fewer letters.</p>' : '<p class="mut">Start typing and matches will show up here.</p>');
}
async function runSearch() {
  searchCtl?.abort();
  const q = query.trim();
  if (q.length < 2) { found = []; drawFound(); return; }
  const ctl = searchCtl = new AbortController();
  try {
    const res = await api.search(q, ctl.signal);
    if (ctl.signal.aborted) return;
    found = res; drawFound();
    await api.pool(res.map(t => async () => {
      if (ctl.signal.aborted) return;
      try { t.where = await api.whereFor(t, S().region); } catch { t.where = ''; }
      const el = document.querySelector(`[data-where="${keyOf(t)}"]`);
      if (el && !ctl.signal.aborted) el.textContent = t.where || "Couldn't check where to watch";
    }));
  } catch (e) { if (e.name !== 'AbortError' && !ctl.signal.aborted) { found = []; drawFound(errBox(e)); } }
}

let favItems = [], favCtl;
function drawFavs() {
  const box = $('#favs'); if (!box) return;
  const seeds = S().taste.seeds, has = new Set(seeds.map(keyOf)), items = [...seeds, ...favItems.filter(t => !has.has(keyOf(t)))];
  box.innerHTML = items.map(t => `<button class="pick" aria-pressed="${has.has(keyOf(t))}" ${act('fav', { k: keyOf(t) })}>${poster(t, 'w342')}<b>${esc(t.title)}</b>${has.has(keyOf(t)) ? 'Picked' : year(t)}</button>`).join('');
}
async function favSearch(q) {
  favCtl?.abort(); const ctl = favCtl = new AbortController();
  try { const r = q.trim().length > 1 ? await api.search(q.trim(), ctl.signal) : await api.popular(); if (!ctl.signal.aborted) { favItems = r; drawFavs(); $('#favs').scrollLeft = 0; if (r.length && q.trim().length > 1) $(`#favs [data-k="${keyOf(r[0])}"]`)?.scrollIntoView({ inline: 'center', block: 'nearest' }); } }
  catch (e) { if (e.name !== 'AbortError' && !ctl.signal.aborted) toast(errText(e)); }
}

function drawDetail() {
  const d = detail, k = keyOf(d), t = S().titles[k], v = S().votes[k]?.v;
  let h = `${backBtn}<div class="head">${poster(d, 'w342')}<div><h1>${esc(d.title)}</h1><div class="mut">${year(d) || 'No date yet'}, ${d.type === 'tv' ? 'show' : 'movie'}<br>${esc(d.where || '')}<br>${rated(d)}</div></div></div>
    <div class="two"><button aria-pressed="${v === 1}" ${act('vote', { k, v: 1 })}>${icon('up')}Like</button><button class="dn" aria-pressed="${v === -1}" ${act('vote', { k, v: -1 })}>${icon('up')}Not for me</button></div>`;
  if (!t) h += `<button class="btn hot" ${act('addDetail')}>Add to my list</button>`;
  else if (d.type === 'movie') h += `<button class="btn ${t.done ? '' : 'hot'}" ${act('movie', { k })}>${t.done ? 'Watched. Tap to undo' : 'Mark as watched'}</button>`;
  if (d.type === 'tv' && d.seasons?.length) {
    const live = t || { ...d, w: {} }, n = nextEp(live), cat = category(live);
    if (t) {
      h += cat === 'towatch' ? `<button class="btn hot" ${act('startShow', { k })}>Start watching</button>`
        : `<h2>${n ? (aired(n.d) ? `You're on season ${n.s}, episode ${n.e}` : `Caught up. Next one ${n.d ? dayName(n.d) : 'has no date yet'}`) : 'You have watched every episode'}</h2><span class="bar"><i style="width:${Math.round(progress(live) * 100)}%"></i></span>`;
    }
    season ??= n?.s ?? d.seasons.at(-1).n;
    const s = d.seasons.find(x => x.n === season) || d.seasons[0], out = s.eps.filter(e => aired(e[1])), all = out.length && out.every(e => isWatched(live, s.n, e[0]));
    h += `<h2>Episodes</h2><div class="chips one" id="seasons">${d.seasons.map(x => `<button aria-pressed="${x === s}" ${act('season', { n: x.n })}>Season ${x.n}</button>`).join('')}</div>`
      + (out.length ? `<button class="btn" ${act('wholeSeason', { on: all ? 0 : 1 })}>${all ? 'Unmark this whole season' : 'Mark whole season watched'}</button>` : '')
      + s.eps.map(([e, date]) => {
        const on = isWatched(live, s.n, e), ready = aired(date), name = d.names?.[`${s.n}/${e}`];
        return `<div class="r ep"><div class="g"><b>${e}. ${esc(name || `Episode ${e}`)}</b>${on ? 'Watched' : ready ? 'Not watched' : date ? `Airs ${dayName(date)}` : 'No date yet'}</div>${ready || on ? `<button class="c" aria-pressed="${on}" aria-label="Episode ${e} watched" ${act('ep', { s: s.n, e })}>${icon('check')}</button>` : ''}</div>`;
      }).join('');
  }
  if (d.overview) h += `<h2>About</h2><p>${esc(d.overview)}</p>`;
  if (t) h += `<h2></h2><button class="btn" ${act('remove', { k })}>Remove from my list</button>`;
  const x = $('#seasons')?.scrollLeft;
  view.innerHTML = h;
  const bar = $('#seasons'); if (bar) { if (x != null) bar.scrollLeft = x; else { const b = bar.querySelector('[aria-pressed=true]'); bar.scrollLeft = b.offsetLeft - 60; } }
}
// Marking something on a show page puts the show on the list first if it isn't there.
const ensure = () => { const k = keyOf(detail); if (!S().titles[k]) S().titles[k] = { ...slim(detail), added: Date.now(), touched: 0, ...(detail.type === 'tv' ? { w: {} } : {}) }; return S().titles[k]; };

// ---------- taps ----------
const actions = {
  open: d => go('t/' + d.k.replace(':', '/')),
  go: d => go(d.to),
  back: () => history.length > 1 ? history.back() : go('up'),
  retry: () => route().name === 'search' ? runSearch() : render(),
  skipInstall: () => { skipInstall = true; render(); },
  undo: () => { undoFn?.(); undoFn = null; save(); toastEl.classList.remove('on'); render(true); },
  tab: d => { listTab = d.id; render(true); },
  async add(d) {
    const t = found.find(x => keyOf(x) === d.k); if (!t) return;
    if (S().titles[d.k]) { go('t/' + d.k.replace(':', '/')); return; }
    const p = add(t); drawFound(); await p;
  },
  addDetail() { add(detail); render(true); },
  watchNext(d) {
    const t = S().titles[d.k], n = nextEp(t); if (!n) return;
    const undo = snapshot(t);
    setWatched(t, n.s, n.e, true); t.touched = Date.now(); save(); render(true);
    toast(`Watched ${t.title}, ${epName(n).toLowerCase()}`, undo); finished(t);
  },
  startShow(d) {
    const t = S().titles[d.k], undo = snapshot(t);
    t.started = true; t.touched = Date.now(); save(); render(true); toast(`${t.title} is in Up next`, undo);
  },
  movie(d) {
    const t = S().titles[d.k], undo = snapshot(t);
    t.done = !t.done; t.touched = Date.now(); save(); render(true);
    toast(t.done ? `Watched ${t.title}` : `${t.title} is back in To watch`, undo); finished(t);
  },
  vote(d) {
    const t = S().titles[d.k] || detail; vote(t, +d.v); render(true);
  },
  season(d) { season = +d.n; drawDetail(); },
  async ep(d) {
    const s = +d.s, e = +d.e, t = ensure(), undo = snapshot(t), on = !isWatched(t, s, e);
    const eps = episodes(t), i = eps.findIndex(x => x.s === s && x.e === e), before = eps.slice(0, i).filter(x => aired(x.d) && !isWatched(t, x.s, x.e));
    setWatched(t, s, e, on); t.touched = Date.now(); save(); drawDetail();
    if (on && i > 0 && !isWatched(t, eps[i - 1].s, eps[i - 1].e) && before.length) {
      const a = await ask('Mark the earlier ones too?', `You have ${before.length} earlier episode${before.length > 1 ? 's' : ''} not marked as watched.`, ['Yes, mark them all', 'No, just this one']);
      if (a === 0) { before.forEach(x => setWatched(t, x.s, x.e, true)); save(); render(true); toast(`Marked ${before.length + 1} episodes`, undo); }
    }
    if (on) finished(t);
  },
  wholeSeason(d) {
    const t = ensure(), undo = snapshot(t), s = t.seasons.find(x => x.n === season);
    s.eps.filter(x => aired(x[1])).forEach(x => setWatched(t, s.n, x[0], d.on === '1')); t.touched = Date.now(); save(); drawDetail();
    toast(d.on === '1' ? `Season ${s.n} watched` : `Season ${s.n} unmarked`, undo); if (d.on === '1') finished(t);
  },
  async remove(d) {
    const t = S().titles[d.k];
    if (await ask(`Remove ${t.title}?`, 'This also forgets which episodes you watched.', ['Remove it', 'Keep it']) === 0) { const undo = snapshot(t); delete S().titles[d.k]; save(); render(true); toast(`Removed ${t.title}`, undo); }
  },
  fav(d) {
    const s = S().taste.seeds, i = s.findIndex(x => keyOf(x) === d.k), x = $('#favs').scrollLeft;
    if (i >= 0) favItems.unshift(...s.splice(i, 1)); else s.push(favItems.find(t => keyOf(t) === d.k));
    save(); drawFavs(); $('#favs').scrollLeft = x;
  },
  genre(d, el) {
    const g = S().taste.genres, i = g.indexOf(d.g);
    i >= 0 ? g.splice(i, 1) : g.push(d.g); el.setAttribute('aria-pressed', i < 0); save();
  },
  tasteDone() {
    if (!S().taste.seeds.length && !S().taste.genres.length) { toast('Pick at least one favorite or genre first.'); return; }
    S().taste.done = true; save(); scrolls['#/foryou'] = 0; go('foryou');
  },
  async backup() {
    const file = new File([JSON.stringify(S())], `tv-tracker-backup-${today()}.json`, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4);
  },
  async readList(d, el) {
    const want = readList($('#list').value);
    if (!want.length) { toast('Paste your list in the box first.'); return; }
    el.disabled = true; el.textContent = 'Looking them up...';
    try {
      const got = await api.pool(want.map(w => async () => ({ want: w, match: bestMatch(w, await api.find(w)), pick: w.next ? 'next' : w.all ? 'all' : 'none' })));
      pasted = got; if (route().name === 'paste') { drawPasted(); scrollTo(0, 0); }
    } catch (e) { toast(errText(e)); el.disabled = false; el.textContent = 'Find my shows'; }
  },
  pick(d) { pasted[d.i].pick = d.id; const x = scrollY; drawPasted(); scrollTo(0, x); },
  dropPasted() { pasted = null; render(); },
  async addPasted(d, el) {
    const list = pasted.filter(x => x.match && x.pick !== 'skip'), old = structuredClone(S()), failed = [], now = Date.now();
    let done = 0;
    view.querySelectorAll('button').forEach(b => { b.disabled = true; });
    el.textContent = `Adding 0 of ${list.length}...`;
    await api.pool(list.map((x, i) => async () => {
      const k = keyOf(x.match);
      try {
        const info = await api.details(x.match.type, x.match.id, S().region), t = S().titles[k] ||= { added: now - i, touched: 0, ...(x.match.type === 'tv' ? { w: {} } : {}) };
        Object.assign(t, slim(info));
        if (t.type === 'movie') { if (x.pick === 'all') t.done = true; }
        else if (x.pick !== 'none') { t.started = true; markFrom(episodes(t), x.pick === 'next' ? x.want.next : null, aired).forEach(e => setWatched(t, e.s, e.e, true)); }
        if (x.pick !== 'none') t.touched = now - i; // keeps the order of the list
        if (x.want.vote && !S().votes[k]) S().votes[k] = { id: t.id, type: t.type, title: t.title, genres: t.genres, v: x.want.vote, at: now };
      } catch { failed.push(x); }
      el.textContent = `Adding ${++done} of ${list.length}...`;
    }), 3);
    if (!store.save()) { store.replace(old); toast("Your phone wouldn't save that. Its storage may be full."); drawPasted(); return; }
    pasted = failed.length ? failed : null;
    if (failed.length) { if (route().name === 'paste') drawPasted(); toast(`${failed.length} didn't load. Tap Add to try again.`); return; }
    listTab = 'watching'; if (route().name === 'paste') go('up');
    toast(`Added ${list.length} to your lists`, () => store.replace(old));
  },
  restore: () => $('#file').click(),
  import: () => $('#trakt').click(),
};
document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (el) actions[el.dataset.act]?.(el.dataset, el); });

let typing;
document.addEventListener('input', e => {
  if (e.target.id === 'q') { query = e.target.value; clearTimeout(typing); typing = setTimeout(runSearch, 250); }
  if (e.target.id === 'fav') { clearTimeout(typing); const v = e.target.value; typing = setTimeout(() => favSearch(v), 250); }
});
document.addEventListener('change', async e => {
  if (e.target.id === 'region') { S().region = e.target.value; save(); found = []; query = ''; detail = null; toast('Updating your list...'); refreshAll(true); }
  if (e.target.id === 'trakt' && e.target.files.length) {
    const picked = [...e.target.files]; e.target.value = '';
    toast('Reading your file...');
    let got = null;
    try {
      const files = [];
      for (const f of picked) files.push(...(/\.zip$/i.test(f.name) ? await unzip(await f.arrayBuffer()) : [{ name: f.name, text: await f.text() }]));
      got = readTrakt(files);
    } catch { /* reported below */ }
    const shows = got && Object.values(got.titles).filter(t => t.type === 'tv').length, films = got && Object.keys(got.titles).length - shows;
    if (!shows && !films) { toast("I couldn't find any shows or movies in that file."); return; }
    toastEl.classList.remove('on');
    const missed = got.noId.length ? ` ${got.noId.length} couldn't be matched, so you'd need to add those yourself: ${got.noId.slice(0, 8).join(', ')}${got.noId.length > 8 ? ' and more' : ''}.` : '';
    if (await ask('Add these to your lists?', `I found ${shows} show${shows === 1 ? '' : 's'} and ${films} movie${films === 1 ? '' : 's'}.${missed}`, ['Add them', 'Cancel']) !== 0) return;
    const old = structuredClone(S()), n = mergeImport(S(), got);
    if (!store.save()) { store.replace(old); toast("Your phone wouldn't save that. Its storage may be full."); return; }
    listTab = 'watching'; go('list');
    toast(`Added ${n.tv} shows and ${n.movie} movies. Posters are loading.`, () => store.replace(old));
    refreshAll();
  }
  if (e.target.id === 'file' && e.target.files[0]) {
    let next = null; try { next = store.clean(JSON.parse(await e.target.files[0].text())); } catch { /* reported below */ }
    e.target.value = '';
    if (!next) { toast("That file isn't a TV Tracker backup."); return; }
    const n = Object.keys(next.titles).length;
    if (await ask('Use this backup?', `It has ${n} title${n === 1 ? '' : 's'} and will replace the lists on this phone now.`, ['Use the backup', 'Cancel']) !== 0) return;
    const old = S(); store.replace(next); detail = null; render(true); toast('Your lists are back', () => store.replace(old)); refreshAll();
  }
});
document.addEventListener('submit', async e => {
  e.preventDefault();
  if (e.target.id !== 'keyform') return;
  const key = $('#tmdb').value.trim(), msg = $('#keymsg'), btn = e.target.querySelector('button');
  if (!/^[\w.-]{20,}$/.test(key)) { msg.textContent = "That doesn't look like a full key. Copy it again and paste the whole thing."; return; }
  btn.disabled = true; msg.textContent = 'Checking...';
  try {
    await api.checkKey(key); store.setKey(key); navigator.storage?.persist?.();
    if (route().name === 'settings') { render(true); toast('Your key works'); } else { location.hash = '#/up'; render(); }
    refreshAll();
  } catch (x) { msg.textContent = x.kind === 'key' ? "TMDB didn't accept that key. Copy it again and paste the whole thing." : errText(x); btn.disabled = false; }
});
// Remove posters that fail to load, so the title underneath shows instead.
document.addEventListener('error', e => { if (e.target.closest?.('.po')) e.target.remove(); }, true);
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
addEventListener('scroll', () => { if (location.hash === lastHash) scrolls[lastHash] = scrollY; }, { passive: true });
addEventListener('hashchange', () => { if (!/^#\/t\//.test(location.hash)) detail = null; else delete scrolls[location.hash]; if (sheetEl.open) sheetEl.close();
  if (Date.now() - toastAt > 500) toastEl.classList.remove('on'); // an old message shouldn't cover the next screen
  render(); lastHash = location.hash; });
addEventListener('storage', e => { if (e.key === store.STORAGE_KEY) { store.load(); render(true); } });
let day = today();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (day !== today()) { day = today(); if (route().name === 'up') render(true); } refreshAll(); } });

store.load(); lastHash = location.hash; render(); refreshAll();
if (store.getKey()) navigator.storage?.persist?.();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
