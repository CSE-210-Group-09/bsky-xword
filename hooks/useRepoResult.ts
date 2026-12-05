import { useEffect, useState } from 'react';
import type { ResultRepo } from '../lib/atproto/publish';
import type { ResultRecord } from '../lib/atproto/result';
import { defaultResultRepo } from './usePublishResult';

/** How long to wait for the repo before playing on as if there is no record. */
export const REPO_CHECK_TIMEOUT_MS = 5000;

/**
 * Today's result from the player's repo (ADR 0005), so a puzzle finished on another
 * device shows as finished here too (#41). Undefined while checking. Null when signed
 * out, when there is no record, or when the check fails or takes longer than
 * REPO_CHECK_TIMEOUT_MS, so a Bluesky outage never stops anyone from playing. A late
 * answer is ignored: publishing checks the repo again, so it still can't duplicate.
 */
export function useRepoResult(
  did: string | undefined,
  date: string,
  repo: ResultRepo = defaultResultRepo,
): ResultRecord | null | undefined {
  // Tagged with the account and date it belongs to, so a new login never sees the last one's answer.
  const key = `${did}/${date}`;
  const [found, setFound] = useState<{ key: string; record: ResultRecord | null }>();

  useEffect(() => {
    if (!did) return;
    let settled = false;
    const finish = (record: ResultRecord | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      setFound({ key, record });
    };
    const timer = setTimeout(() => finish(null), REPO_CHECK_TIMEOUT_MS);
    repo.getRecord(did, date).then(
      (stored) => finish(stored?.value ?? null),
      () => finish(null),
    );
    return () => { settled = true; clearTimeout(timer); };
  }, [did, date, key, repo]);

  if (!did) return null;
  return found?.key === key ? found.record : undefined;
}
