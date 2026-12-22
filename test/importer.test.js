import test from 'node:test';
import assert from 'node:assert/strict';
import { readTrakt, mergeImport } from '../js/importer.js';
const show = { title: 'Dark', year: 2017, ids: { trakt: 1, tmdb: 70523 } }, movie = { title: 'Dune', year: 2021, ids: { tmdb: 5 } }, at = '2024-01-01T00:00:00.000Z';
const f = (name, d) => ({ name, text: JSON.stringify(d) });
const files = [
  f('watched-shows.json', [{ plays: 2, last_watched_at: at, show, seasons: [{ number: 0, episodes: [{ number: 1, plays: 1 }] }, { number: 1, episodes: [{ number: 2, plays: 1 }, { number: 1, plays: 1 }] }] }]),
  f('watched-history.json', [{ watched_at: at, type: 'episode', show, episode: { season: 1, number: 3 } }, { watched_at: at, type: 'movie', movie }]),
  f('ratings.json', [{ rated_at: at, rating: 9, type: 'show', show }, { rated_at: at, rating: 2, type: 'movie', movie }, { rated_at: at, rating: 9, type: 'episode', show, episode: {} }]),
  f('lists-watchlist.json', [{ listed_at: at, type: 'show', show: { title: 'Silo', ids: { tmdb: 7 } } }, { listed_at: at, type: 'show', show: { title: 'Lost One', ids: {} } }]),
  f('lists-custom.json', [{ listed_at: at, type: 'movie', movie: { title: 'Skip', ids: { tmdb: 8 } } }]),
  f('collection.json', [{ last_collected_at: at, show: { title: 'Owned', ids: { tmdb: 9 } }, seasons: [{ number: 1, episodes: [{ number: 1, collected_at: at }] }] }]),
  f('profile.json', { username: 'x' }), { name: 'bad.json', text: '{' },
];
test('reads watched, history, ratings and watchlist, and ignores the rest', () => {
  const r = readTrakt(files);
  assert.deepEqual(Object.keys(r.titles).sort(), ['movie:5', 'tv:7', 'tv:70523']);
  assert.deepEqual(r.titles['tv:70523'].w, { 1: [1, 2, 3] }); assert.equal(r.titles['movie:5'].done, true);
  assert.equal(r.votes['tv:70523'].v, 1); assert.equal(r.votes['movie:5'].v, -1); assert.deepEqual(r.noId, ['Lost One']);
});
test('merging keeps existing progress and votes', () => {
  const s = { titles: { 'tv:70523': { id: 70523, type: 'tv', title: 'Dark', genres: ['drama'], w: { 2: [1] }, touched: 0 } }, votes: { 'tv:70523': { v: -1, genres: [] } } };
  assert.deepEqual(mergeImport(s, readTrakt(files)), { tv: 1, movie: 1 });
  assert.deepEqual(s.titles['tv:70523'].w, { 1: [1, 2, 3], 2: [1] }); assert.equal(s.votes['tv:70523'].v, -1);
});
import { readList, bestMatch, markFrom } from '../js/importer.js';
test('reads a pasted list', () => {
  assert.deepEqual(readList("The Bear (2022) next S5E1\n\n- Carrie (2026) next S2E1 liked\nSilo\nDune (2021) movie watched\nThe Watched"), [
    { type: 'tv', title: 'The Bear', year: '2022', next: { s: 5, e: 1 } }, { type: 'tv', title: 'Carrie', year: '2026', vote: 1, next: { s: 2, e: 1 } },
    { type: 'tv', title: 'Silo' }, { type: 'movie', title: 'Dune', year: '2021', all: true }, { type: 'tv', title: 'The Watched' }]);
});
test('matches by name and year before popularity', () => {
  const r = [{ title: 'Below Deck', date: '2013-01-01' }, { title: 'Below', date: '2010-01-01' }, { title: 'Below', date: '2026-10-08' }];
  assert.equal(bestMatch({ title: 'below', year: '2026' }, r), r[2]); assert.equal(bestMatch({ title: 'zzz' }, []), null);
});
test('marks only what came out before the next episode', () => {
  const eps = [[1, 1], [1, 2], [2, 1], [2, 2]].map(([s, e]) => ({ s, e, d: s * e === 4 ? '' : '2020' }));
  assert.equal(markFrom(eps, { s: 2, e: 1 }, Boolean).length, 2); assert.equal(markFrom(eps, null, Boolean).length, 3);
});
