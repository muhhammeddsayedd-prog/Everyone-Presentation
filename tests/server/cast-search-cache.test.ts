import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cachedRead, createSearchCache } from '../../apps/web/lib/cast-search-cache.ts';

test('cast search cache: a fresh first page answers at once, an old one is read again', async () => {
  let clock = 0; const cache = createSearchCache<string>(10, 1000, () => clock);
  let loads = 0; const load = async () => `page ${++loads}`;
  assert.equal(await cachedRead(cache, '/q=mo', load), 'page 1');
  assert.equal(await cachedRead(cache, '/q=mo', load), 'page 1');
  clock = 1001;
  assert.equal(await cachedRead(cache, '/q=mo', load), 'page 2');
});

test('cast search cache: a failed or cancelled read is never kept', async () => {
  const cache = createSearchCache<string>();
  await assert.rejects(cachedRead(cache, '/q=mo', async () => { throw new DOMException('Aborted', 'AbortError'); }));
  assert.equal(cache.size, 0);
  assert.equal(await cachedRead(cache, '/q=mo', async () => 'fresh'), 'fresh');
});

test('cast search cache: bounded, least recently used first out, and cleared on demand', () => {
  const cache = createSearchCache<number>(2);
  cache.set('a', 1); cache.set('b', 2); cache.get('a'); cache.set('c', 3);
  assert.equal(cache.get('b'), undefined); assert.equal(cache.get('a'), 1); assert.equal(cache.get('c'), 3);
  cache.clear(); assert.equal(cache.size, 0);
});
