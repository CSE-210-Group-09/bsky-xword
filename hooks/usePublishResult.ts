import { useCallback, useEffect, useRef, useState } from 'react';
import { oauthResultRepo, publishResult, type ResultRepo } from '../lib/atproto/publish';
import { clearPending, clearStalePending, loadPending, savePending } from '../lib/atproto/pendingPublish';
import { RESULT_COLLECTION, type ResultRecord } from '../lib/atproto/result';

export type PublishStatus = 'idle' | 'publishing' | 'published' | 'failed';

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

// Mock login (VITE_AUTH_MODE=mock) has no real account or PDS, so the repo write is faked.
// Same check as MOCK_AUTH in useAuth, repeated so tests that replace useAuth with a fake
// still load this hook. A mock account has no repo to read back, so it never has a record
// from another device; keeping nothing also stops one test's finished puzzle leaking into
// the next. POST /api/results is still sent, so browser tests can stub and observe it;
// against the real server it fails, because the server can't fetch a mock record.
const MOCK_AUTH = import.meta.env.VITE_AUTH_MODE === 'mock' && !import.meta.env.PROD;
const mockRepo: ResultRepo = {
  getRecord: async () => null,
  createRecord: async (did, record) => `at://${did}/${RESULT_COLLECTION}/${record.puzzleDate}`,
};
export const defaultResultRepo: ResultRepo = MOCK_AUTH ? mockRepo : oauthResultRepo;
const defaultFetcher: Fetcher = (url, init) => fetch(url, init);

/**
 * Publishes the player's first completion (#41): saves it locally first so it is
 * never lost, writes it to their repo, and indexes it on our server. A result left
 * pending by an earlier visit is retried when the page loads.
 */
export function usePublishResult(
  did: string | undefined,
  date: string,
  repo: ResultRepo = defaultResultRepo,
  fetcher: Fetcher = defaultFetcher,
) {
  const [status, setStatus] = useState<PublishStatus>('idle');
  // Only one publish at a time, e.g. a Retry click while the load-time retry is running.
  const inFlight = useRef(false);

  const run = useCallback(async (record: ResultRecord) => {
    if (!did || inFlight.current) return;
    inFlight.current = true;
    setStatus('publishing');
    try {
      await publishResult(repo, did, record, fetcher);
      clearPending(did, record.puzzleDate);
      setStatus('published');
    } catch {
      setStatus('failed');
    } finally {
      inFlight.current = false;
    }
  }, [did, repo, fetcher]);

  /** Publish a new completion. It is saved first, so a failure or a closed tab can't lose it. */
  const publish = useCallback((record: ResultRecord) => {
    if (!did) return;
    savePending(did, record);
    void run(record);
  }, [did, run]);

  /** Try the pending result again, for the Retry button. */
  const retry = useCallback(() => {
    if (!did) return;
    const pending = loadPending(did, date);
    if (pending) void run(pending);
  }, [did, date, run]);

  // A result that didn't get through on an earlier visit is retried on load;
  // ones left from earlier days are dropped.
  useEffect(() => {
    clearStalePending(date);
    retry();
  }, [date, retry]);

  return { status, publish, retry };
}
