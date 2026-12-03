import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRecordFetcher, parseResultUri, RecordFetchError } from '../lib/atproto/records.js';
import { RESULT_COLLECTION } from '../types/atproto.js';

const DID = 'did:plc:abcdefghijklmnopqrstuvwx';
const PDS = 'https://pds.example.com';
const json = (body: unknown, status = 200) => Response.json(body, { status });
const didDoc = (endpoint: unknown = PDS, id = DID) => ({
  id, service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: endpoint }],
});

/** Routes requests by URL prefix; anything unmatched fails loudly. */
function fakeFetch(routes: Record<string, () => Response | Promise<Response>>) {
  const calls: string[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    assert.equal(init?.redirect, 'error');
    const key = Object.keys(routes).find(prefix => url.startsWith(prefix));
    if (!key) throw new Error(`unexpected request ${url}`);
    return routes[key]();
  }) as typeof fetch;
  return { fn, calls };
}

const rejection = (promise: Promise<unknown>, kind: 'not-found' | 'unavailable') =>
  assert.rejects(promise, error => error instanceof RecordFetchError && error.kind === kind);

test('parseResultUri accepts only result-collection URIs keyed by date', () => {
  assert.deepEqual(parseResultUri(`at://${DID}/${RESULT_COLLECTION}/2026-11-18`), { did: DID, rkey: '2026-11-18' });
  for (const bad of [
    '', 'https://example.com', `at://${DID}`, `at://${DID}/app.bsky.feed.post/2026-11-18`,
    `at://${DID}/${RESULT_COLLECTION}/self`, `at://${DID}/${RESULT_COLLECTION}/2026-02-30`,
    `at://${DID}/${RESULT_COLLECTION}/2026-11-18/extra`, `at://alice.bsky.social/${RESULT_COLLECTION}/2026-11-18`,
  ]) {
    assert.equal(parseResultUri(bad), null, bad);
  }
});

test('resolves did:plc through the directory and reads the record from the PDS', async () => {
  const { fn, calls } = fakeFetch({
    'https://plc.directory/': () => json(didDoc()),
    [`${PDS}/xrpc/com.atproto.repo.getRecord`]: () => json({ uri: 'x', cid: 'bafy123', value: { a: 1 } }),
  });
  const fetched = await createRecordFetcher({ fetch: fn }).getResultRecord({ did: DID, rkey: '2026-11-18' });
  assert.deepEqual(fetched, { value: { a: 1 }, cid: 'bafy123' });
  assert.equal(calls[0], `https://plc.directory/${DID}`);
  const query = new URL(calls[1]).searchParams;
  assert.equal(query.get('repo'), DID);
  assert.equal(query.get('collection'), RESULT_COLLECTION);
  assert.equal(query.get('rkey'), '2026-11-18');
});

test('resolves did:web from .well-known', async () => {
  const did = 'did:web:alice.example.com';
  const { fn, calls } = fakeFetch({
    'https://alice.example.com/.well-known/did.json': () => json(didDoc(PDS, did)),
    [PDS]: () => json({ cid: 'c', value: {} }),
  });
  await createRecordFetcher({ fetch: fn }).getResultRecord({ did, rkey: '2026-11-18' });
  assert.equal(calls.length, 2);
});

test('a missing DID or record is not-found', async () => {
  const noDid = fakeFetch({ 'https://plc.directory/': () => json({ message: 'DID not registered' }, 404) });
  await rejection(createRecordFetcher({ fetch: noDid.fn }).getResultRecord({ did: DID, rkey: '2026-11-18' }), 'not-found');

  const noRecord = fakeFetch({
    'https://plc.directory/': () => json(didDoc()),
    [PDS]: () => json({ error: 'RecordNotFound', message: 'Could not locate record' }, 400),
  });
  await rejection(createRecordFetcher({ fetch: noRecord.fn }).getResultRecord({ did: DID, rkey: '2026-11-18' }), 'not-found');

  await rejection(createRecordFetcher({ fetch: noRecord.fn }).getResultRecord({ did: 'did:key:z6Mk', rkey: '2026-11-18' }), 'not-found');
});

test('network failures, server errors, and malformed responses are unavailable', async () => {
  const rejectAll = (async () => { throw new TypeError('fetch failed'); }) as typeof fetch;
  await rejection(createRecordFetcher({ fetch: rejectAll }).getResultRecord({ did: DID, rkey: '2026-11-18' }), 'unavailable');

  const serverError = fakeFetch({
    'https://plc.directory/': () => json(didDoc()),
    [PDS]: () => json({ error: 'InternalServerError' }, 500),
  });
  await rejection(createRecordFetcher({ fetch: serverError.fn }).getResultRecord({ did: DID, rkey: '2026-11-18' }), 'unavailable');

  const badRequest = fakeFetch({
    'https://plc.directory/': () => json(didDoc()),
    [PDS]: () => json({ error: 'InvalidRequest' }, 400),
  });
  await rejection(createRecordFetcher({ fetch: badRequest.fn }).getResultRecord({ did: DID, rkey: '2026-11-18' }), 'unavailable');

  const noCid = fakeFetch({
    'https://plc.directory/': () => json(didDoc()),
    [PDS]: () => json({ value: {} }),
  });
  await rejection(createRecordFetcher({ fetch: noCid.fn }).getResultRecord({ did: DID, rkey: '2026-11-18' }), 'unavailable');

  const notJson = fakeFetch({ 'https://plc.directory/': () => new Response('<html>') });
  await rejection(createRecordFetcher({ fetch: notJson.fn }).getResultRecord({ did: DID, rkey: '2026-11-18' }), 'unavailable');
});

test('refuses DID documents that point at internal or non-https hosts', async () => {
  for (const endpoint of [
    'http://pds.example.com', 'https://localhost', 'https://127.0.0.1', 'https://169.254.169.254',
    'https://[::1]', 'https://intranet', 'https://localhost.', 'https://foo.localhost', 'https://2130706433', 'https://0x7f.1', 'https://printer.local', 'https://user:pw@pds.example.com', 42, null,
  ]) {
    const { fn, calls } = fakeFetch({ 'https://plc.directory/': () => json(didDoc(endpoint)) });
    await rejection(createRecordFetcher({ fetch: fn }).getResultRecord({ did: DID, rkey: '2026-11-18' }), 'unavailable');
    assert.equal(calls.length, 1, `${String(endpoint)} must not be fetched`);
  }
});

test('refuses a DID document for a different DID and unsafe did:web hosts', async () => {
  const mismatch = fakeFetch({ 'https://plc.directory/': () => json(didDoc(PDS, 'did:plc:someoneelse')) });
  await rejection(createRecordFetcher({ fetch: mismatch.fn }).getResultRecord({ did: DID, rkey: '2026-11-18' }), 'unavailable');

  for (const host of ['localhost', 'localhost.', '127.0.0.1', 'example.com%3A8080', 'internal', 'a.local']) {
    const { fn, calls } = fakeFetch({});
    await rejection(createRecordFetcher({ fetch: fn }).getResultRecord({ did: `did:web:${host}`, rkey: '2026-11-18' }), 'not-found');
    assert.equal(calls.length, 0, host);
  }
});

test('rejects oversized responses', async () => {
  const { fn } = fakeFetch({ 'https://plc.directory/': () => new Response(JSON.stringify({ pad: 'x'.repeat(300_000) })) });
  await rejection(createRecordFetcher({ fetch: fn }).getResultRecord({ did: DID, rkey: '2026-11-18' }), 'unavailable');
});

test('accepts the did#atproto_pds service id form and ignores unknown record fields', async () => {
  const { fn } = fakeFetch({
    'https://plc.directory/': () => json({ id: DID, service: [
      { id: '#atproto_labeler', serviceEndpoint: 'https://wrong.example.com' },
      { id: `${DID}#atproto_pds`, serviceEndpoint: `${PDS}/` },
    ] }),
    [`${PDS}/xrpc/`]: () => json({ cid: 'c', value: { future: true } }),
  });
  const fetched = await createRecordFetcher({ fetch: fn }).getResultRecord({ did: DID, rkey: '2026-11-18' });
  assert.deepEqual(fetched.value, { future: true });
});

test('a request that exceeds the timeout is unavailable', async () => {
  const hang = ((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
  })) as typeof fetch;
  await rejection(createRecordFetcher({ fetch: hang, timeoutMs: 20 }).getResultRecord({ did: DID, rkey: '2026-11-18' }), 'unavailable');
});
