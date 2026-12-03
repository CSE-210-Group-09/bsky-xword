import { useEffect, useState } from 'react';
import type { ResultRepo } from '../lib/atproto/publish';
import type { ResultRecord } from '../lib/atproto/result';
import { defaultResultRepo } from './usePublishResult';

/**
 * Today's result from the player's repo (ADR 0005), so a puzzle finished on another
 * device shows as finished here too (#41). Undefined while checking. Null when signed
 * out, when there is no record, or when the check fails, so a Bluesky outage never
 * stops anyone from playing.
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
    let cancelled = false;
    repo.getRecord(did, date).then(
      (stored) => { if (!cancelled) setFound({ key, record: stored?.value ?? null }); },
      () => { if (!cancelled) setFound({ key, record: null }); },
    );
    return () => { cancelled = true; };
  }, [did, date, key, repo]);

  if (!did) return null;
  return found?.key === key ? found.record : undefined;
}
