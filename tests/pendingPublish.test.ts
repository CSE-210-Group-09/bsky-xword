import { describe, expect, it } from 'vitest';
import { clearPending, clearStalePending, loadPending, savePending } from '../lib/atproto/pendingPublish';
import { RESULT_COLLECTION, type ResultRecord } from '../lib/atproto/result';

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

describe('pending publish', () => {
  it('keeps the record until it is cleared', () => {
    savePending(DID, record, localStorage);
    expect(loadPending(DID, '2026-11-18', localStorage)).toEqual(record);

    clearPending(DID, '2026-11-18', localStorage);
    expect(loadPending(DID, '2026-11-18', localStorage)).toBeNull();
  });

  it('keeps each account separate', () => {
    savePending(DID, record, localStorage);
    expect(loadPending('did:plc:someone-else', '2026-11-18', localStorage)).toBeNull();
    clearPending(DID, '2026-11-18', localStorage);
  });

  it('ignores a corrupted value', () => {
    localStorage.setItem(`bsky-xword:publish:2026-11-18:${DID}`, '{not json');
    expect(loadPending(DID, '2026-11-18', localStorage)).toBeNull();
    clearPending(DID, '2026-11-18', localStorage);
  });

  it('does nothing when storage is blocked', () => {
    expect(() => savePending(DID, record, null)).not.toThrow();
    expect(loadPending(DID, '2026-11-18', null)).toBeNull();
    expect(() => clearPending(DID, '2026-11-18', null)).not.toThrow();
  });

  it('clears results left pending for other dates, and leaves other keys alone', () => {
    savePending(DID, record, localStorage);
    savePending(DID, { ...record, puzzleDate: '2026-11-19' }, localStorage);
    localStorage.setItem('unrelated', 'x');

    clearStalePending('2026-11-19', localStorage);

    expect(loadPending(DID, '2026-11-18', localStorage)).toBeNull();
    expect(loadPending(DID, '2026-11-19', localStorage)).not.toBeNull();
    expect(localStorage.getItem('unrelated')).toBe('x');
    localStorage.clear();
  });
});
