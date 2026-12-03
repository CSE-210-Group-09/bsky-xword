import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useRepoResult } from '../hooks/useRepoResult';
import { memoryResultRepo, type ResultRepo } from '../lib/atproto/publish';
import { RESULT_COLLECTION, type ResultRecord } from '../lib/atproto/result';

const DID = 'did:plc:tester';
const DATE = '2026-11-18';

const record: ResultRecord = {
  $type: RESULT_COLLECTION,
  puzzleId: 'mini-test-01',
  puzzleDate: DATE,
  timeSeconds: 83,
  revealCount: 1,
  checkCount: 0,
  completedAt: '2026-11-18T19:20:30.123Z',
};

describe('useRepoResult', () => {
  it('is undefined while checking, then the record from another device', async () => {
    const repo = memoryResultRepo();
    await repo.createRecord(DID, record);

    const { result } = renderHook(() => useRepoResult(DID, DATE, repo));

    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toEqual(record));
  });

  it('is null when there is no record for today', async () => {
    const repo = memoryResultRepo();
    const { result } = renderHook(() => useRepoResult(DID, DATE, repo));

    await waitFor(() => expect(result.current).toBeNull());
  });

  it('is null when the check fails, so a Bluesky outage never blocks playing', async () => {
    const repo: ResultRepo = {
      getRecord: vi.fn().mockRejectedValue(new Error('PDS down')),
      createRecord: vi.fn(),
    };
    const { result } = renderHook(() => useRepoResult(DID, DATE, repo));

    await waitFor(() => expect(result.current).toBeNull());
  });

  it('is null right away when signed out, without asking the repo', () => {
    const repo = memoryResultRepo();
    const getRecord = vi.spyOn(repo, 'getRecord');
    const { result } = renderHook(() => useRepoResult(undefined, DATE, repo));

    expect(result.current).toBeNull();
    expect(getRecord).not.toHaveBeenCalled();
  });

  it("never shows one account's record to the next account", async () => {
    const repo = memoryResultRepo();
    await repo.createRecord(DID, record);
    const { result, rerender } = renderHook(({ did }) => useRepoResult(did, DATE, repo), {
      initialProps: { did: DID },
    });
    await waitFor(() => expect(result.current).toEqual(record));

    rerender({ did: 'did:plc:someone-else' });

    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toBeNull());
  });
});
