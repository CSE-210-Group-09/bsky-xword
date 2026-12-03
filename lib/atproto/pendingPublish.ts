import { browserStorage } from '../puzzles/progress';
import { validateResultRecord, type ResultRecord } from './result';

const KEY_PREFIX = 'bsky-xword:publish:';

function pendingKey(date: string, did: string): string {
  return `${KEY_PREFIX}${date}:${did}`;
}

/**
 * Remember a finished result until it is published, so a failure, a closed tab or
 * a reload never loses it. The exact record is kept, so a retry sends the same data.
 */
export function savePending(did: string, record: ResultRecord, storage = browserStorage()): void {
  try {
    storage?.setItem(pendingKey(record.puzzleDate, did), JSON.stringify(record));
  } catch {
    // Storage blocked or full: publishing still runs now, there's just no retry on reload.
  }
}

/** The result still waiting to be published for this account and date, or null. */
export function loadPending(did: string, date: string, storage = browserStorage()): ResultRecord | null {
  try {
    const raw = storage?.getItem(pendingKey(date, did));
    if (!raw) return null;
    const result = validateResultRecord(JSON.parse(raw));
    return result.success && result.value.puzzleDate === date ? result.value : null;
  } catch {
    return null;
  }
}

/** Remove results left pending for any other date (they can't be published any more). */
export function clearStalePending(date: string, storage = browserStorage()): void {
  try {
    if (!storage) return;
    const stale: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(KEY_PREFIX) && !key.startsWith(`${KEY_PREFIX}${date}:`)) stale.push(key);
    }
    stale.forEach((key) => storage.removeItem(key));
  } catch {
    // A few stale entries are harmless.
  }
}

/** Forget the pending result once the server has indexed it. */
export function clearPending(did: string, date: string, storage = browserStorage()): void {
  try {
    storage?.removeItem(pendingKey(date, did));
  } catch {
    // Leaving it only means one harmless extra publish on the next load.
  }
}
