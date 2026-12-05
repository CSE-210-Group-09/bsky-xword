import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { usePublishResult } from '../hooks/usePublishResult';
import { memoryResultRepo } from '../lib/atproto/publish';
import { loadPending, savePending } from '../lib/atproto/pendingPublish';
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

const ok = () => vi.fn(async () => new Response('{}', { status: 200 }));
const fails = () => vi.fn(async () => new Response('{}', { status: 502 }));

describe('usePublishResult', () => {
  it('publishes and clears the pending result', async () => {
    const repo = memoryResultRepo();
    const fetcher = ok();
    const { result } = renderHook(() => usePublishResult(DID, DATE, repo, fetcher));

    act(() => result.current.publish(record));

    await waitFor(() => expect(result.current.status).toBe('published'));
    expect(loadPending(DID, DATE)).toBeNull();
  });

  it('shows failed and keeps the result when the server is down, then Retry publishes it', async () => {
    const repo = memoryResultRepo();
    const fetcher = fails();
    const { result } = renderHook(() => usePublishResult(DID, DATE, repo, fetcher));

    act(() => result.current.publish(record));
    await waitFor(() => expect(result.current.status).toBe('failed'));
    expect(loadPending(DID, DATE)).toEqual(record);

    fetcher.mockResolvedValue(new Response('{}', { status: 200 }));
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.status).toBe('published'));
    expect(loadPending(DID, DATE)).toBeNull();
  });

  it('retries a result left pending by an earlier visit when the page loads', async () => {
    savePending(DID, record);
    const repo = memoryResultRepo();
    const fetcher = ok();

    const { result } = renderHook(() => usePublishResult(DID, DATE, repo, fetcher));

    await waitFor(() => expect(result.current.status).toBe('published'));
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('does nothing before login', () => {
    const repo = memoryResultRepo();
    const fetcher = ok();
    const { result } = renderHook(() => usePublishResult(undefined, DATE, repo, fetcher));

    act(() => result.current.publish(record));

    expect(result.current.status).toBe('idle');
    expect(fetcher).not.toHaveBeenCalled();
  });
});
