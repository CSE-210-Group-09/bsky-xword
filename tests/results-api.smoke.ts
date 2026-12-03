import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { RecordFetchError, type RecordFetcher } from '../lib/atproto/records.js';
import { openResultsDatabase } from '../lib/db/index.js';
import { PuzzleUnavailableError, type PuzzleSource } from '../lib/puzzles/today.js';
import { createApp, type AppOptions } from '../server/app.js';
import type { Puzzle } from '../types/index.js';
import { RESULT_COLLECTION } from '../types/atproto.js';

const DID = 'did:plc:abcdefghijklmnopqrstuvwx';
const DATE = '2026-11-20';
const URI = `at://${DID}/${RESULT_COLLECTION}/${DATE}`;
const record = (overrides: Record<string, unknown> = {}) => ({
  $type: RESULT_COLLECTION, puzzleId: `mini-${DATE}`, puzzleDate: DATE,
  timeSeconds: 83, revealCount: 1, checkCount: 0, completedAt: '2026-11-20T18:00:00.000Z', ...overrides,
});

const puzzles: PuzzleSource = {
  async getPuzzleForDate(date) {
    if (date === DATE) return { id: `mini-${DATE}`, date } as Puzzle;
    throw new PuzzleUnavailableError(date === '2026-11-19' ? 'invalid' : 'missing', date);
  },
};

/** Serves `value` for any URI, or throws, as configured per test. */
function fetcher(outcome: unknown | Error, cid = 'bafy1'): RecordFetcher & { calls: number } {
  return {
    calls: 0,
    async getResultRecord() {
      this.calls++;
      if (outcome instanceof Error) throw outcome;
      return { value: outcome, cid };
    },
  };
}

async function withServer(options: AppOptions, run: (post: (body: unknown) => Promise<Response>) => Promise<void>) {
  const database = options.database ?? openResultsDatabase(':memory:');
  const server = createApp({ database, puzzles, ...options }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await run(body => fetch(`${base}/api/results`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }));
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => (error ? reject(error) : resolve())));
    database.close();
  }
}

const errorCode = async (response: Response) => (await response.json()).error.code;

test('indexes a valid record and returns the entry', async () => {
  const records = fetcher(record());
  await withServer({ records }, async post => {
    const response = await post({ uri: URI });
    assert.equal(response.status, 200);
    const entry = await response.json();
    assert.deepEqual({ ...entry, indexedAt: undefined }, {
      did: DID, puzzleDate: DATE, puzzleId: `mini-${DATE}`, timeSeconds: 83, revealCount: 1, checkCount: 0,
      completedAt: '2026-11-20T18:00:00.000Z', uri: URI, cid: 'bafy1', indexedAt: undefined,
    });
    assert.ok(!Number.isNaN(Date.parse(entry.indexedAt)));
  });
});

test('posting the same URI twice is idempotent: one row, refreshed from the repo', async () => {
  const database = openResultsDatabase(':memory:');
  const close = database.close.bind(database);
  database.close = () => {}; // keep it open to inspect after the server stops
  const records = fetcher(record());
  await withServer({ records, database }, async post => {
    await post({ uri: URI });
    records.getResultRecord = async () => ({ value: record({ timeSeconds: 70 }), cid: 'bafy2' });
    assert.equal((await post({ uri: URI })).status, 200);
  });
  const rows = database.getResultsForDate(DATE, [DID]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].timeSeconds, 70);
  assert.equal(rows[0].cid, 'bafy2');
  close();
});

test('400 for a missing, malformed, or wrong-collection URI, without fetching', async () => {
  const records = fetcher(record());
  await withServer({ records }, async post => {
    for (const body of [
      {}, { uri: 5 }, { uri: 'nope' }, { uri: `at://${DID}/app.bsky.feed.post/${DATE}` },
      { uri: `at://${DID}/${RESULT_COLLECTION}/not-a-date` }
    ]) {
      const response = await post(body);
      assert.equal(response.status, 400, JSON.stringify(body));
      assert.equal(await errorCode(response), 'INVALID_URI');
    }
  });
  assert.equal(records.calls, 0);
});

test('404 when the record or DID does not exist', async () => {
  await withServer({ records: fetcher(new RecordFetchError('not-found', 'Record not found')) }, async post => {
    const response = await post({ uri: URI });
    assert.equal(response.status, 404);
    assert.equal(await errorCode(response), 'RECORD_NOT_FOUND');
  });
});

test('422 for records that fail validation', async () => {
  const cases: [string, unknown, string?][] = [
    ['not an object', 'hello'],
    ['wrong $type', record({ $type: 'app.bsky.feed.post' })],
    ['negative time', record({ timeSeconds: -1 })],
    ['bad datetime', record({ completedAt: 'yesterday' })],
    ['date differs from rkey', record({ puzzleDate: '2026-11-21' })],
  ];
  for (const [name, value] of cases) {
    await withServer({ records: fetcher(value) }, async post => {
      const response = await post({ uri: URI });
      assert.equal(response.status, 422, name);
      assert.equal(await errorCode(response), 'INVALID_RECORD', name);
    });
  }
});

test('422 for an unknown puzzle date or a puzzleId that does not match', async () => {
  await withServer({ records: fetcher(record({ puzzleId: 'mini-other' })) }, async post => {
    const response = await post({ uri: URI });
    assert.equal(response.status, 422);
    assert.equal(await errorCode(response), 'UNKNOWN_PUZZLE');
  });
  const future = '2026-12-31';
  await withServer({ records: fetcher(record({ puzzleDate: future })) }, async post => {
    const response = await post({ uri: `at://${DID}/${RESULT_COLLECTION}/${future}` });
    assert.equal(response.status, 422);
    assert.equal(await errorCode(response), 'UNKNOWN_PUZZLE');
  });
});

test('502 when the PDS or DID host is unreachable', async () => {
  const original = console.error;
  console.error = () => {};
  try {
    await withServer({ records: fetcher(new RecordFetchError('unavailable', 'Record request failed')) }, async post => {
      const response = await post({ uri: URI });
      assert.equal(response.status, 502);
      assert.equal(await errorCode(response), 'UPSTREAM_ERROR');
    });
  } finally {
    console.error = original;
  }
});

test('503 when results are not configured', async () => {
  await withServer({ records: undefined }, async post => {
    const response = await post({ uri: URI });
    assert.equal(response.status, 503);
  });
});

test('an invalid puzzle file is a server error, not a client error', async () => {
  const original = console.error;
  console.error = () => {};
  try {
    await withServer({ records: fetcher(record({ puzzleDate: '2026-11-19' })) }, async post => {
      const response = await post({ uri: `at://${DID}/${RESULT_COLLECTION}/2026-11-19` });
      assert.equal(response.status, 500);
    });
  } finally {
    console.error = original;
  }
});

test('malformed JSON and oversized bodies get the standard error envelope', async () => {
  await withServer({ records: fetcher(record()) }, async post => {
    assert.equal((await post('{')).status, 400); // JSON.stringify("{") is a bare string, rejected by strict parsing
    const big = await post({ uri: URI, pad: 'x'.repeat(40_000) });
    assert.equal(big.status, 413);
  });
});
