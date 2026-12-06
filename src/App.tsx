import { useEffect, useRef, useState } from 'react';
import type { AuthUser, Clue, Direction, Puzzle, Tab } from '../types';
import { useTodayPuzzle } from '../hooks/useTodayPuzzle';
import { clearStaleProgress, loadProgress, PROGRESS_VERSION, saveProgress, type SavedProgress } from '../lib/puzzles/progress';
import { emptyMarks } from '../lib/puzzles/grid';
import type { ResultRecord } from '../lib/atproto/result';
import { buildResultRecord, type ResultRepo } from '../lib/atproto/publish';
import { useCrossword } from '../hooks/useCrossword';
import { useTimer } from '../hooks/useTimer';
import { useAuth } from '../hooks/useAuth';
import { useLeaderboard } from '../hooks/useLeaderboard';
import { usePublishResult, type Fetcher } from '../hooks/usePublishResult';
import { useRepoResult } from '../hooks/useRepoResult';
import { Header } from '../components/layout/Header';
import { LoginGate } from '../components/layout/LoginGate';
import { CurrentClueBar } from '../components/crossword/CurrentClueBar';
import { Grid } from '../components/crossword/Grid';
import { CluesPanel } from '../components/crossword/CluesPanel';
import { LeaderboardPanel, type LeaderboardStatus } from '../components/leaderboard/LeaderboardPanel';
import { CompletionModal } from '../components/modals/CompletionModal';

/** Loads today's puzzle from the server (ADR 0007), then hands it to the game. */
export default function App() {
  const today = useTodayPuzzle();

  if (today.status !== 'ready' || !today.puzzle) {
    return (
      <div className="app-container">
        <div className="puzzle-status" role={today.status === 'error' ? 'alert' : 'status'}>
          {today.status === 'loading' && <p>Loading today's puzzle...</p>}
          {today.status === 'missing' && <p>No puzzle today, check back later.</p>}
          {today.status === 'error' && (
            <>
              <p>Couldn't load today's puzzle. Check your connection and try again.</p>
              <button className="btn btn-primary" onClick={today.retry}>
                Retry
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  return <PlayPuzzle puzzle={today.puzzle} />;
}

interface PlayPuzzleProps {
  puzzle: Puzzle;
  /** Where results are read and written (#41); tests pass fakes, the app uses the defaults. */
  repo?: ResultRepo;
  fetcher?: Fetcher;
}

/** A loaded puzzle behind the login gate (#32). */
export function PlayPuzzle({ puzzle, repo, fetcher }: PlayPuzzleProps) {
  const auth = useAuth();
  const locked = auth.status !== 'signed-in';
  // A result already in the player's repo, e.g. from another device (#41)
  const repoResult = useRepoResult(auth.user?.did, puzzle.date, repo);

  if (auth.user && repoResult === undefined) {
    return (
      <div className="app-container">
        <div className="puzzle-status" role="status">
          <p>Checking for today's result...</p>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* key resets the grid and timer so the next account doesn't inherit them */}
      <Game
        key={auth.user?.did ?? 'signed-out'}
        puzzle={puzzle}
        user={auth.user}
        locked={locked}
        onLogout={auth.logout}
        repoResult={repoResult ?? null}
        repo={repo}
        fetcher={fetcher}
      />
      {locked && <LoginGate status={auth.status} onLogin={auth.login} error={auth.error} />}
    </>
  );
}

interface GameProps {
  puzzle: Puzzle;
  user?: AuthUser;
  locked: boolean;
  onLogout: () => void;
  /** Today's result already in the player's repo, or null when there is none. */
  repoResult: ResultRecord | null;
  repo?: ResultRepo;
  fetcher?: Fetcher;
}

/** One play of a puzzle. Rendered only once the puzzle has loaded. */
function Game({ puzzle, user, locked, onLogout, repoResult, repo, fetcher }: GameProps) {

  // The player's saved progress for today's puzzle (ADR 0013), read once before the first
  // render so the grid and timer start where they left off. Nothing is loaded behind the
  // login gate; Game remounts with the account's key once the player signs in.
  const [saved] = useState(() => {
    if (!user) return null;
    clearStaleProgress(puzzle.date);
    const local = loadProgress(puzzle, user.did);
    if (!repoResult) return local;
    // Finished on another device (#41): the first completion is final (ADR 0008), so its
    // time and counts win, in the header too. Keep this browser's own finished grid if it has one.
    const fromRecord = finishedFromRecord(puzzle, user.did, repoResult);
    return local?.completed ? { ...fromRecord, grid: local.grid, revealed: local.revealed } : fromRecord;
  });

  const [showModal, setShowModal] = useState(false);
  // Active side panel tab: 'clues' or 'leaderboard'
  const [activeTab, setActiveTab] = useState<Tab>('clues');
  // Frozen first completion score, saved with the rest of the progress
  const [userFirstScore, setUserFirstScore] = useState<number | null>(saved?.finalSeconds ?? null);

  const [timerActive, setTimerActive] = useState(!saved?.completed);
  const timer = useTimer({
    running: timerActive && !locked,
    initialElapsed: saved?.elapsedSeconds,
    initialPenalties: saved?.penaltySeconds,
  });

  // Stop the timer, freeze the first completion time and show the modal. Auto-fill falls back to 45s if the timer has not ticked yet.
  // getTotalSeconds() includes a penalty from the same click, e.g. revealing the last square.
  const handleComplete = (assisted: boolean) => {
    setTimerActive(false);
    const total = timer.getTotalSeconds();
    setUserFirstScore((prev) => {
      if (prev === null) {
        return assisted && total <= 0 ? 45 : total;
      }
      return prev;
    });
    setShowModal(true);
  };

  const crossword = useCrossword(puzzle, {
    disabled: showModal || locked,
    onComplete: handleComplete,
    onPenalty: timer.addPenalty,
    initial: saved ?? undefined,
  });

  const publisher = usePublishResult(user?.did, puzzle.date, repo, fetcher);

  // Publish the first completion once (#41, ADR 0008). This is an effect rather than part of
  // handleComplete so the counts include a reveal that finished the puzzle. A completion
  // restored from storage isn't published again here; usePublishResult retries anything
  // still pending.
  const publishStarted = useRef(saved?.completed ?? false);
  useEffect(() => {
    if (!crossword.isCompleted || userFirstScore === null || publishStarted.current) return;
    publishStarted.current = true;
    publisher.publish(buildResultRecord(puzzle, {
      timeSeconds: userFirstScore,
      revealCount: crossword.revealCount,
      checkCount: crossword.checkCount,
    }));
  }, [crossword.isCompleted, userFirstScore, crossword.revealCount, crossword.checkCount, puzzle, publisher.publish]);

  // Save on every change, including each timer tick (about 10-20 µs a write, ADR 0013).
  // Nothing is saved behind the login gate.
  useEffect(() => {
    if (!user) return;
    saveProgress({
      version: PROGRESS_VERSION,
      date: puzzle.date,
      did: user.did,
      grid: crossword.grid,
      revealed: crossword.revealed,
      incorrect: crossword.incorrect,
      elapsedSeconds: timer.elapsedSeconds,
      penaltySeconds: timer.penaltySeconds,
      revealCount: crossword.revealCount,
      checkCount: crossword.checkCount,
      completed: crossword.isCompleted,
      finalSeconds: userFirstScore,
    }, undefined, { fromRepo: repoResult !== null });
  }, [
    user, repoResult, puzzle.date, crossword.grid, crossword.revealed, crossword.incorrect, timer.elapsedSeconds,
    timer.penaltySeconds, crossword.revealCount, crossword.checkCount, crossword.isCompleted, userFirstScore,
  ]);

  const handleClueClick = (clue: Clue, dir: Direction) => {
    setActiveTab('clues');
    crossword.selectClue(clue, dir);
  };
  
  // Friend times stay hidden until the player finishes (ADR 0009), so fetch only then.
  const solved = userFirstScore !== null;
  const leaderboard = useLeaderboard({ did: user?.did, date: puzzle.date, enabled: solved });
  const leaderboardStatus: LeaderboardStatus =
    leaderboard.status === 'ready' || leaderboard.status === 'error' ? leaderboard.status : 'loading';

  // The first fetch can beat our own result into the index (#41), so fetch again once
  // it is published: the player's row, the badge and the share rank then appear
  // without reopening the panel.
  const { refresh: refreshLeaderboard } = leaderboard;
  useEffect(() => {
    if (publisher.status === 'published') refreshLeaderboard();
  }, [publisher.status, refreshLeaderboard]);

  // Fetch again whenever the tab opens, so friends who finished since show up.
  // Skip it while a fetch is already running (e.g. right after completion).
  const openLeaderboard = () => {
    setActiveTab('leaderboard');
    if (leaderboard.status === 'ready' || leaderboard.status === 'error') leaderboard.refresh();
  };

  return (
    <div className={`app-container ${locked ? 'app-locked' : ''}`} inert={locked}>
      <Header
        secondsElapsed={timer.displayedSeconds}
        recentPenalty={timer.recentPenalty}
        penaltyCount={timer.penaltyCount}
        user={user}
        onLogout={onLogout}
      />
      <CurrentClueBar activeClue={crossword.activeClue} direction={crossword.direction} />

      <main className="puzzle-layout">
        <div className="grid-container">
          <Grid
            puzzle={puzzle}
            grid={crossword.grid}
            revealed={crossword.revealed}
            incorrect={crossword.incorrect}
            selectedCell={crossword.selectedCell}
            direction={crossword.direction}
            activeClue={crossword.activeClue}
            onCellClick={crossword.selectCell}
          />

          {/* Solving help (ADR 0008 penalties), plus a dev-only testing control */}
          <div className="controls-bar">
            {/* Penalty buttons don't take focus on click, so a later Enter keypress
                can't trigger them again and charge the penalty twice. */}
            <button
              className="btn btn-secondary"
              onMouseDown={(e) => e.preventDefault()}
              onClick={crossword.revealCell}
              disabled={crossword.isCompleted}
              title="Fill the selected square with its answer (+10s)"
            >
              Reveal square
            </button>
            <button
              className="btn btn-secondary"
              onMouseDown={(e) => e.preventDefault()}
              onClick={crossword.checkPuzzle}
              disabled={crossword.isCompleted}
              title="Mark every wrong letter in the grid (+30s)"
            >
              Check puzzle
            </button>
            {/* Stripped from production builds */}
            {import.meta.env.DEV && (
              <button
                className="btn btn-test"
                onClick={crossword.autoFill}
                title="Automatically fills the correct solution to test completion and leaderboard"
              >
                ⚡ Quick Fill (Test Solved)
              </button>
            )}
          </div>

          {/* Publish status (#41), kept small so it doesn't distract from the puzzle */}
          {publisher.status === 'publishing' && (
            <p className="publish-status" role="status">Publishing your result…</p>
          )}
          {publisher.status === 'published' && (
            <p className="publish-status" role="status">Result published ✓</p>
          )}
          {publisher.status === 'failed' && (
            <p className="publish-status publish-failed" role="alert">
              Couldn't publish your result.{' '}
              <button className="btn btn-secondary btn-small" onClick={publisher.retry}>Retry</button>
            </p>
          )}
        </div>

        {/* Side Panel with Tabs (Clues & Friends Leaderboard) */}
        <div className="side-panel">
          <div className="tabs-header">
            <button
              className={`tab-btn ${activeTab === 'clues' ? 'active' : ''}`}
              onClick={() => setActiveTab('clues')}
            >
              📝 Clues
            </button>
            <button
              className={`tab-btn ${activeTab === 'leaderboard' ? 'active' : ''}`}
              onClick={openLeaderboard}
            >
              👥 Friends Leaderboard
              {leaderboard.rank !== null && <span className="tab-pill">#{leaderboard.rank}</span>}
            </button>
          </div>

          <div className="panel-content">
            {activeTab === 'clues' && (
              <CluesPanel
                clues={puzzle.clues}
                direction={crossword.direction}
                activeClue={crossword.activeClue}
                onClueClick={handleClueClick}
              />
            )}
            {activeTab === 'leaderboard' && (
              <LeaderboardPanel
                solved={solved}
                status={leaderboardStatus}
                entries={leaderboard.entries}
                onRetry={leaderboard.refresh}
              />
            )}
          </div>
        </div>
      </main>

      {showModal && (
        <CompletionModal
          puzzleDate={puzzle.date}
          secondsElapsed={timer.secondsElapsed}
          currentUserRank={leaderboard.rank}
          status={leaderboardStatus}
          ranked={leaderboard.entries}
          onViewLeaderboard={() => {
            setShowModal(false);
            openLeaderboard();
          }}
          onClose={() => setShowModal(false)}
        />
      )}
    </div>
  );
}

/** A finished puzzle rebuilt from the player's result record, for a device with nothing saved. */
function finishedFromRecord(puzzle: Puzzle, did: string, record: ResultRecord): SavedProgress {
  return {
    version: PROGRESS_VERSION,
    date: puzzle.date,
    did,
    grid: puzzle.solution.map((row) => row.map((cell) => (cell === '#' ? '' : cell))),
    revealed: emptyMarks(puzzle.size),
    incorrect: emptyMarks(puzzle.size),
    elapsedSeconds: record.timeSeconds,
    penaltySeconds: 0,
    revealCount: record.revealCount,
    checkCount: record.checkCount,
    completed: true,
    finalSeconds: record.timeSeconds,
  };
}
