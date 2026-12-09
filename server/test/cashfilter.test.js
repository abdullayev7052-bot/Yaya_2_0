import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refineFeed, feedFacets } from '../src/erp/cash.js';

const rows = [
  { label: 'TR-1', type: "Mijoz to'lovi", party: 'Xolmurod', role: 'customer', role_label: 'Mijoz', method: 'Naqd', by: 'user:a', by_name: 'Barkamol', amount: 15000, note: null, cashbox: 'Asosiy kassa' },
  { label: 'TL-2', type: "Xonadonga to'lov", party: 'Aziz', role: 'household', role_label: 'Xonadon', method: 'Karta', by: 'user:b', by_name: 'Dilnoza', amount: 7000, note: 'avans', cashbox: 'Seh kassa' },
];

test('Kassa filtrlari: kontragent, to\'lov turi, usul, kim, qidiruv', () => {
  assert.deepEqual(refineFeed(rows, { party: 'Aziz' }).map((r) => r.label), ['TL-2']);
  assert.deepEqual(refineFeed(rows, { type: "Mijoz to'lovi" }).map((r) => r.label), ['TR-1']);
  assert.deepEqual(refineFeed(rows, { method: 'Karta', by: 'user:b' }).map((r) => r.label), ['TL-2']);
  assert.deepEqual(refineFeed(rows, { q: 'barkamol 15000' }).map((r) => r.label), ['TR-1']);
  assert.deepEqual(refineFeed(rows, { q: 'AVANS' }).map((r) => r.label), ['TL-2']);
  assert.equal(refineFeed(rows, { party: 'Aziz', role: 'customer' }).length, 0);
  const f = feedFacets(rows);
  assert.deepEqual(f.parties, ['Aziz', 'Xolmurod']);
  assert.deepEqual(f.people.map((p) => p.name), ['Barkamol', 'Dilnoza']);
  assert.deepEqual(f.methods, ['Karta', 'Naqd']);
});
