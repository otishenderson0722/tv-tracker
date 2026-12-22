import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../js/logic.js';
import { clean } from '../js/store.js';
const show = (o = {}) => ({ id: 1, type: 'tv', title: 'A', genres: ['drama'], w: {}, ended: true, seasons: [{ n: 1, eps: [[1, '2020-01-01'], [2, '2020-01-08']] }, { n: 2, eps: [[1, '2026-12-22'], [2, '2026-12-29']] }], ...o });
const N = '2026-12-22';
test('next episode crosses seasons and follows the furthest watched', () => {
  const t = show(); assert.deepEqual(L.nextEp(t), { s: 1, e: 1, d: '2020-01-01' });
  L.setWatched(t, 1, 2, true); assert.equal(L.nextEp(t).s, 2);
  L.setWatched(t, 1, 2, false); assert.deepEqual(t.w, {});
});
test('categories', () => {
  assert.equal(L.category(show()), 'towatch'); assert.equal(L.category(show({ started: true })), 'watching');
  assert.equal(L.category(show({ w: { 2: [2] } })), 'watched'); assert.equal(L.category(show({ w: { 2: [2] }, ended: false })), 'watching');
  assert.equal(L.category(show({ w: { 1: [1] }, seasons: undefined })), 'watching');
});
test('up next hides unaired; this week lists it without repeating up next', () => {
  const a = show({ w: { 1: [1, 2] } }), titles = { 'tv:1': a };
  assert.equal(L.upNext(titles, N).length, 1); assert.equal(L.thisWeek(titles, N).length, 0);
  L.setWatched(a, 2, 1, true);
  assert.equal(L.upNext(titles, N).length, 0); assert.equal(L.thisWeek(titles, '2026-12-23')[0].ep.e, 2);
});
test('dates cross month and year ends', () => assert.equal(L.plusDays('2026-12-29', 6), '2027-01-04'));
test('picks explain themselves, respect thumbs, and rows are newest first', () => {
  const it = (id, date, genres = ['scifi']) => ({ id, type: 'tv', title: 'T' + id, date, genres, rating: 7, votes: 100 });
  const state = { titles: { 'tv:9': show({ id: 9 }) }, votes: { 'tv:5': { ...it(5, ''), v: 1 }, 'tv:6': { ...it(6, '', ['reality']), v: -1 } }, taste: { seeds: [{ ...it(4, ''), title: 'Dark' }], genres: ['scifi'] } };
  const s = L.seedsFrom(state); assert.equal(s.up.length, 2); assert.equal(s.down.length, 1);
  const r = L.rank({ state, upRecs: [{ seed: s.up.find(x => x.id === 4), items: [it(9, ''), it(10, '2020-01-01'), it(11, '2021-01-01')] }], downRecs: [{ items: [it(10, '')] }], genreRows: [{ genre: 'scifi', items: [it(10, '2020-01-01'), it(12, '2026-01-01'), it(5, '2026-02-01')] }] });
  assert.equal(r.top[0].item.id, 11); assert.equal(r.top[0].why, 'Because you liked Dark');
  assert.ok(!r.top.some(x => x.item.id === 9 || x.item.id === 5));
  assert.deepEqual(r.rows[0].items.map(x => x.item.id), [12, 10]); assert.match(r.rows[0].items[0].why, /follow sci-fi/);
});
test('backups: good ones survive, bad ones are refused', () => {
  const s = { version: 1, region: 'US', titles: { 'tv:1': show({ w: { 1: [1] } }) }, votes: {}, taste: { seeds: [], genres: ['drama'], done: true } };
  assert.deepEqual(clean(JSON.parse(JSON.stringify(s))), s);
  assert.equal(clean({ hello: 1 }), null); assert.equal(clean([]), null);
  assert.deepEqual(clean({ version: 1, titles: { x: { id: 'z' } } }).titles, {});
});
