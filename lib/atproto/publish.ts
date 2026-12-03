import type { Puzzle } from '../../types';
import { RESULT_COLLECTION, parseResultRecord, type ResultRecord } from './result';
import { restoreSession } from './oauth';

/** A result record already in the player's repo. */
export interface StoredResult {
  uri: string;
  value: ResultRecord;
}

/** Reads and writes result records in the player's repo, so tests and mock login can use a fake. */
export interface ResultRepo {
  /** Today's record, or null when the player hasn't published one. */
  getRecord(did: string, date: string): Promise<StoredResult | null>;
  /** Creates the record with rkey = puzzleDate and resolves its AT URI. */
  createRecord(did: string, record: ResultRecord): Promise<string>;
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** The record for a first completion (ADR 0005). Throws if any field is invalid. */
export function buildResultRecord(
  puzzle: Puzzle,
  score: { timeSeconds: number; revealCount: number; checkCount: number },
): ResultRecord {
  return parseResultRecord({
    $type: RESULT_COLLECTION,
    puzzleId: puzzle.id,
    puzzleDate: puzzle.date,
    ...score,
    completedAt: new Date().toISOString(),
  });
}

/** The player's PDS, through their OAuth session (#37). */
export const oauthResultRepo: ResultRepo = {
  async getRecord(did, date) {
    const session = await restoreSession(did);
    const params = new URLSearchParams({ repo: did, collection: RESULT_COLLECTION, rkey: date });
    const response = await session.fetchHandler(`/xrpc/com.atproto.repo.getRecord?${params}`);
    if (response.status === 400 || response.status === 404) {
      // A PDS reports a missing record as HTTP 400 with error "RecordNotFound".
      const body = await response.json().catch(() => undefined) as { error?: string } | undefined;
      if (response.status === 404 || body?.error === 'RecordNotFound') return null;
    }
    if (!response.ok) throw new Error(`getRecord failed: HTTP ${response.status}`);
    const body = await response.json() as { uri: string; value: unknown };
    return { uri: body.uri, value: parseResultRecord(body.value) };
  },
  async createRecord(did, record) {
    const session = await restoreSession(did);
    const response = await session.fetchHandler('/xrpc/com.atproto.repo.createRecord', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repo: did, collection: RESULT_COLLECTION, rkey: record.puzzleDate, record }),
    });
    if (!response.ok) throw new Error(`createRecord failed: HTTP ${response.status}`);
    const body = await response.json() as { uri: string };
    return body.uri;
  },
};

/**
 * Write the record to the player's repo, then ask our server to index it (#40).
 * A record already in the repo wins: the first completion is final (ADR 0008),
 * and a retry after a server failure reuses it instead of writing a duplicate.
 * Resolves the URI that was indexed; rejects when either step fails.
 */
export async function publishResult(
  repo: ResultRepo,
  did: string,
  record: ResultRecord,
  fetcher: Fetcher = (url, init) => fetch(url, init),
): Promise<string> {
  const existing = await repo.getRecord(did, record.puzzleDate);
  const uri = existing?.uri ?? await repo.createRecord(did, record);

  const response = await fetcher('/api/results', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ uri }),
  });
  if (!response.ok) throw new Error(`POST /api/results failed: HTTP ${response.status}`);
  return uri;
}

/** A repo kept in memory, for tests: one record per account and date, like a real PDS. */
export function memoryResultRepo(): ResultRepo {
  const records = new Map<string, StoredResult>();
  return {
    async getRecord(did, date) {
      return records.get(`${did}/${date}`) ?? null;
    },
    async createRecord(did, record) {
      const uri = `at://${did}/${RESULT_COLLECTION}/${record.puzzleDate}`;
      records.set(`${did}/${record.puzzleDate}`, { uri, value: record });
      return uri;
    },
  };
}
