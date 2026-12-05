import { describe, expect, it, vi } from 'vitest';
import { buildResultRecord, publishResult, type ResultRepo, type StoredResult } from '../lib/atproto/publish';
import { RESULT_COLLECTION, type ResultRecord } from '../lib/atproto/result';
import { EASY_PUZZLE } from '../lib/puzzles/puzzleData';

const DID = 'did:plc:tester';

const record: ResultRecord = {
  $type: RESULT_COLLECTION,
  puzzleId: 'mini-test-01',
  puzzleDate: '2026-11-18',
  timeSeconds: 83,
  revealCount: 1,
  checkCount: 0,
  completedAt: '2026-11-18T19:20:30.123Z',
};

/** An in-memory repo: one record per date, like a real PDS with rkey = puzzleDate. */
function fakeRepo(initial: StoredResult[] = []) {
  const records = new Map(initial.map((r) => [r.value.puzzleDate, r]));
  const repo: ResultRepo = {
    getRecord: vi.fn(async (_did: string, date: string) => records.get(date) ?? null),
    createRecord: vi.fn(async (did: string, value: ResultRecord) => {
      const uri = `at://${did}/${RESULT_COLLECTION}/${value.puzzleDate}`;
      records.set(value.puzzleDate, { uri, value });
      return uri;
    }),
  };
  return { repo, records };
}

const ok = () => vi.fn(async () => new Response('{}', { status: 200 }));
const fails = () => vi.fn(async () => new Response('{}', { status: 502 }));

describe('buildResultRecord', () => {
  it('fills in the puzzle and a valid completion time', () => {
    const built = buildResultRecord(EASY_PUZZLE, { timeSeconds: 40, revealCount: 2, checkCount: 1 });
    expect(built).toMatchObject({
      $type: RESULT_COLLECTION,
      puzzleId: EASY_PUZZLE.id,
      puzzleDate: EASY_PUZZLE.date,
      timeSeconds: 40,
      revealCount: 2,
      checkCount: 1,
    });
  });

  it('throws on an invalid score instead of publishing it', () => {
    expect(() => buildResultRecord(EASY_PUZZLE, { timeSeconds: -1, revealCount: 0, checkCount: 0 })).toThrow();
  });
});

describe('publishResult', () => {
  it('creates the record, then sends its URI to the server', async () => {
    const { repo } = fakeRepo();
    const fetcher = ok();

    const uri = await publishResult(repo, DID, record, fetcher);

    expect(uri).toBe(`at://${DID}/${RESULT_COLLECTION}/2026-11-18`);
    expect(repo.createRecord).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith('/api/results', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ uri }),
    }));
  });

  it('a retry after a server failure does not create a second record', async () => {
    const { repo, records } = fakeRepo();

    await expect(publishResult(repo, DID, record, fails())).rejects.toThrow();
    await publishResult(repo, DID, record, ok());

    expect(repo.createRecord).toHaveBeenCalledTimes(1);
    expect(records.size).toBe(1);
  });

  it('keeps a record from another device instead of overwriting it', async () => {
    const first: StoredResult = {
      uri: `at://${DID}/${RESULT_COLLECTION}/2026-11-18`,
      value: { ...record, timeSeconds: 50 },
    };
    const { repo, records } = fakeRepo([first]);
    const fetcher = ok();

    const uri = await publishResult(repo, DID, { ...record, timeSeconds: 99 }, fetcher);

    expect(uri).toBe(first.uri);
    expect(repo.createRecord).not.toHaveBeenCalled();
    expect(records.get('2026-11-18')?.value.timeSeconds).toBe(50);
  });

  it('fails without telling the server when the repo write fails', async () => {
    const { repo } = fakeRepo();
    vi.mocked(repo.createRecord).mockRejectedValueOnce(new Error('PDS down'));
    const fetcher = ok();

    await expect(publishResult(repo, DID, record, fetcher)).rejects.toThrow('PDS down');
    expect(fetcher).not.toHaveBeenCalled();
  });
});
