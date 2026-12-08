import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlayPuzzle } from '../src/App';
import { EASY_PUZZLE } from '../lib/puzzles/puzzleData';
import { REVEAL_PENALTY_SECONDS } from '../hooks/useTimer';
import { memoryResultRepo } from '../lib/atproto/publish';
import { RESULT_COLLECTION } from '../lib/atproto/result';
import { PROGRESS_VERSION } from '../lib/puzzles/progress';

const whiteCells = EASY_PUZZLE.solution.flatMap((line, row) =>
  line.flatMap((letter, col) => (letter === '#' ? [] : [{ row, col }])),
);
const cellAt = (container: HTMLElement, row: number, col: number) =>
  container.querySelector(`.cell[data-row="${row}"][data-col="${col}"]`) as HTMLElement;

beforeEach(() => { vi.useFakeTimers(); });

/** Get past the login gate (#32), as a player would. */
async function logIn(handle = 'tester.bsky.social') {
  await act(async () => {}); // let the auth check on mount finish (#37)
  fireEvent.change(screen.getByLabelText('Bluesky handle'), { target: { value: handle } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Log in with Bluesky' }));
  });
}
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('finishing the puzzle with a reveal (#27)', () => {
  it('counts the final reveal penalty in the timer, the frozen score and the shared time', async () => {
    // No server in unit tests: the leaderboard fetch fails, which doesn't affect the score.
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 502 })));
    const { container } = render(<PlayPuzzle puzzle={EASY_PUZZLE} />);
    await logIn();
    const [last, ...rest] = [...whiteCells].reverse();
    for (const { row, col } of rest) {
      fireEvent.click(cellAt(container, row, col));
      fireEvent.keyDown(window, { key: EASY_PUZZLE.solution[row][col] });
    }
    fireEvent.click(cellAt(container, last.row, last.col));
    fireEvent.click(screen.getByRole('button', { name: 'Reveal square' }));

    // The clock never ticked, so the whole time is the reveal penalty.
    const total = REVEAL_PENALTY_SECONDS;
    const shown = `0:${String(total).padStart(2, '0')}`;
    expect(container.querySelector('.timer-box')?.textContent).toContain(shown);
    expect(container.querySelector('.stat-value')?.textContent).toContain(shown);

    const share = screen.getByRole('link', { name: 'Share to Bluesky' }).getAttribute('href') ?? '';
    expect(decodeURIComponent(share)).toContain(shown);
  });
});

describe('saved progress (#29)', () => {
  const did = 'did:plc:mock-tester.bsky.social';
  const key = `bsky-xword:progress:${EASY_PUZZLE.date}:${did}`;
  const marks = () => EASY_PUZZLE.solution.map((line) => line.map(() => false));
  const progress = (overrides: Record<string, unknown>) => ({
    version: 2,
    date: EASY_PUZZLE.date,
    did,
    grid: EASY_PUZZLE.solution.map((line) => line.map(() => '')),
    revealed: marks(),
    incorrect: marks(),
    elapsedSeconds: 0,
    penaltySeconds: 0,
    revealCount: 0,
    checkCount: 0,
    completed: false,
    finalSeconds: null,
    ...overrides,
  });

  beforeEach(() => localStorage.clear());

  it('saves letters as they are typed', async () => {
    const { container } = render(<PlayPuzzle puzzle={EASY_PUZZLE} />);
    await logIn();
    fireEvent.click(cellAt(container, 0, 0));
    fireEvent.keyDown(window, { key: 'q' });

    expect(JSON.parse(localStorage.getItem(key)!).grid[0][0]).toBe('Q');
  });

  it('picks up a solve in progress where it left off', async () => {
    const grid = EASY_PUZZLE.solution.map((line) => line.map(() => ''));
    grid[1][0] = EASY_PUZZLE.solution[1][0];
    grid[0][0] = EASY_PUZZLE.solution[0][0];
    const revealed = marks();
    revealed[0][0] = true;
    localStorage.setItem(key, JSON.stringify(progress({
      grid, revealed, elapsedSeconds: 65, penaltySeconds: 10, revealCount: 1,
    })));
    const { container } = render(<PlayPuzzle puzzle={EASY_PUZZLE} />);
    await logIn();

    expect(cellAt(container, 1, 0).textContent).toContain(EASY_PUZZLE.solution[1][0]);
    expect(cellAt(container, 0, 0).className).toContain('revealed');
    expect(container.querySelector('.timer-box')?.textContent).toContain('1:15');
  });

  it('shows a finished puzzle as finished: time frozen, leaderboard available', async () => {
    const grid = EASY_PUZZLE.solution.map((line) => line.map((l) => (l === '#' ? '' : l)));
    localStorage.setItem(key, JSON.stringify(progress({
      grid, elapsedSeconds: 80, penaltySeconds: 30, checkCount: 1, completed: true, finalSeconds: 110,
    })));
    // Already finished, so the leaderboard is fetched straight away (#43).
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      date: EASY_PUZZLE.date,
      entries: [{ did, handle: 'tester.bsky.social', timeSeconds: 110, rank: 1, isCurrentUser: true }],
    })));
    const { container } = render(<PlayPuzzle puzzle={EASY_PUZZLE} />);
    await logIn();
    await act(async () => { vi.advanceTimersByTime(3000); });

    expect(container.querySelector('.timer-box')?.textContent).toContain('1:50');
    await act(async () => {});
    const myRow = container.querySelector('.leaderboard-item.is-current-user');
    expect(myRow?.querySelector('.user-time-pill')?.textContent).toBe('1:50');
  });

  it('neither loads nor saves progress while signed out', async () => {
    localStorage.setItem(key, JSON.stringify(progress({ elapsedSeconds: 80 })));
    const { container } = render(<PlayPuzzle puzzle={EASY_PUZZLE} />);

    expect(container.querySelector('.timer-box')?.textContent).toContain('0:00');
    expect(Object.keys(localStorage)).toEqual([key]);
  });

  it('clears progress saved for an earlier puzzle', async () => {
    localStorage.setItem('bsky-xword:progress:2026-11-01', JSON.stringify(progress({ date: '2026-11-01' })));
    render(<PlayPuzzle puzzle={EASY_PUZZLE} />);
    await logIn();

    expect(localStorage.getItem('bsky-xword:progress:2026-11-01')).toBeNull();
  });
});

describe('publishing the result (#41)', () => {
  const did = 'did:plc:mock-tester.bsky.social';
  const ok = () => vi.fn(async () => new Response('{}', { status: 200 }));
  // Publishing is a short chain of promises (repo, then server); let it finish.
  const settle = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });

  /** Type every answer, so the last letter finishes the puzzle. */
  function solve(container: HTMLElement, cells = whiteCells) {
    for (const { row, col } of cells) {
      fireEvent.click(cellAt(container, row, col));
      fireEvent.keyDown(window, { key: EASY_PUZZLE.solution[row][col] });
    }
  }

  beforeEach(() => localStorage.clear());

  it('writes the first completion to the repo, sends its URI to the server, and says so', async () => {
    const repo = memoryResultRepo();
    const fetcher = ok();
    const { container } = render(<PlayPuzzle puzzle={EASY_PUZZLE} repo={repo} fetcher={fetcher} />);
    await logIn();
    await settle();

    solve(container);
    await settle();

    const stored = await repo.getRecord(did, EASY_PUZZLE.date);
    expect(stored?.value).toMatchObject({
      $type: RESULT_COLLECTION, puzzleId: EASY_PUZZLE.id, puzzleDate: EASY_PUZZLE.date, revealCount: 0, checkCount: 0,
    });
    expect(fetcher).toHaveBeenCalledWith('/api/results', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ uri: stored!.uri }),
    }));
    expect(screen.getByText(/Result published/)).toBeTruthy();
  });

  it('counts a reveal that finishes the puzzle in the published record', async () => {
    const repo = memoryResultRepo();
    const { container } = render(<PlayPuzzle puzzle={EASY_PUZZLE} repo={repo} fetcher={ok()} />);
    await logIn();
    await settle();

    const [last, ...rest] = [...whiteCells].reverse();
    solve(container, rest);
    fireEvent.click(cellAt(container, last.row, last.col));
    fireEvent.click(screen.getByRole('button', { name: 'Reveal square' }));
    await settle();

    const stored = await repo.getRecord(did, EASY_PUZZLE.date);
    expect(stored?.value).toMatchObject({ revealCount: 1, timeSeconds: REVEAL_PENALTY_SECONDS });
  });

  it('shows Retry when the server fails, and Retry publishes without writing the record twice', async () => {
    const repo = memoryResultRepo();
    const createRecord = vi.spyOn(repo, 'createRecord');
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response('{}', { status: 502 }))
      .mockResolvedValue(new Response('{}', { status: 200 }));
    const { container } = render(<PlayPuzzle puzzle={EASY_PUZZLE} repo={repo} fetcher={fetcher} />);
    await logIn();
    await settle();

    solve(container);
    await settle();
    expect(screen.getByText(/Couldn't publish your result/)).toBeTruthy();

    fireEvent.click(within(screen.getByText(/Couldn't publish your result/)).getByRole('button', { name: 'Retry' }));
    await settle();

    expect(screen.getByText(/Result published/)).toBeTruthy();
    expect(createRecord).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('fetches the leaderboard again once the result is published, so the player appears without reopening it', async () => {
    // The first fetch runs on completion, before our result is indexed (#41, #43).
    let indexed = false;
    const leaderboardFetch = vi.fn(async () => Response.json({
      date: EASY_PUZZLE.date,
      entries: [
        { did: 'did:plc:alice', handle: 'alice.bsky.social', timeSeconds: 20, rank: 1, isCurrentUser: false },
        ...(indexed ? [{ did, handle: 'tester.bsky.social', timeSeconds: 30, rank: 2, isCurrentUser: true }] : []),
      ],
    }));
    vi.stubGlobal('fetch', leaderboardFetch);
    let release!: () => void;
    const publishFetcher = vi.fn(() => new Promise<Response>((resolve) => {
      release = () => { indexed = true; resolve(new Response('{}', { status: 200 })); };
    }));
    const { container } = render(<PlayPuzzle puzzle={EASY_PUZZLE} repo={memoryResultRepo()} fetcher={publishFetcher} />);
    await logIn();
    await settle();

    solve(container);
    await settle();
    expect(leaderboardFetch).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.leaderboard-item.is-current-user')).toBeNull();

    release();
    await settle();

    expect(screen.getByText(/Result published/)).toBeTruthy();
    expect(leaderboardFetch).toHaveBeenCalledTimes(2);
    expect(container.querySelector('.leaderboard-item.is-current-user')?.textContent).toContain('tester.bsky.social');
  });

  it('opens finished, with no new publish, when the account already has today\'s result', async () => {
    const repo = memoryResultRepo();
    await repo.createRecord(did, {
      $type: RESULT_COLLECTION, puzzleId: EASY_PUZZLE.id, puzzleDate: EASY_PUZZLE.date,
      timeSeconds: 95, revealCount: 0, checkCount: 1, completedAt: '2026-11-18T19:20:30.123Z',
    });
    const fetcher = ok();
    const { container } = render(<PlayPuzzle puzzle={EASY_PUZZLE} repo={repo} fetcher={fetcher} />);
    await logIn();
    await settle();
    act(() => { vi.advanceTimersByTime(3000); });

    expect(cellAt(container, 0, 0).textContent).toContain(EASY_PUZZLE.solution[0][0]);
    expect(container.querySelector('.timer-box')?.textContent).toContain('1:35');
    expect((screen.getByRole('button', { name: 'Reveal square' }) as HTMLButtonElement).disabled).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("uses the repo's time everywhere when this browser saved a different finish", async () => {
    // This browser finished at 120s, but the account's record (the first completion) says 95s.
    const grid = EASY_PUZZLE.solution.map((line) => line.map((cell) => (cell === '#' ? '' : cell)));
    const marks = grid.map((line) => line.map(() => false));
    const key = `bsky-xword:progress:${EASY_PUZZLE.date}:${did}`;
    localStorage.setItem(key, JSON.stringify({
      version: PROGRESS_VERSION, date: EASY_PUZZLE.date, did, grid, revealed: marks, incorrect: marks,
      elapsedSeconds: 110, penaltySeconds: 10, revealCount: 1, checkCount: 0, completed: true, finalSeconds: 120,
    }));
    const repo = memoryResultRepo();
    await repo.createRecord(did, {
      $type: RESULT_COLLECTION, puzzleId: EASY_PUZZLE.id, puzzleDate: EASY_PUZZLE.date,
      timeSeconds: 95, revealCount: 0, checkCount: 1, completedAt: '2026-11-18T19:20:30.123Z',
    });
    const { container } = render(<PlayPuzzle puzzle={EASY_PUZZLE} repo={repo} fetcher={ok()} />);
    await logIn();
    await settle();

    expect(container.querySelector('.timer-box')?.textContent).toContain('1:35');
    // Saved too, so the page still shows 95s if the repo can't be reached on a later visit.
    expect(JSON.parse(localStorage.getItem(key)!).finalSeconds).toBe(95);
  });
});

