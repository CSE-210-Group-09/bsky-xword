import { useState } from 'react';
import type { AuthUser, Clue, Direction, Tab } from '../types';
import { EASY_PUZZLE } from '../lib/puzzles/puzzleData';
import { useCrossword } from '../hooks/useCrossword';
import { useTimer } from '../hooks/useTimer';
import { useAuth } from '../hooks/useAuth';
import { useLeaderboard } from '../hooks/useLeaderboard';
import { Header } from '../components/layout/Header';
import { LoginGate } from '../components/layout/LoginGate';
import { CurrentClueBar } from '../components/crossword/CurrentClueBar';
import { Grid } from '../components/crossword/Grid';
import { CluesPanel } from '../components/crossword/CluesPanel';
import { LeaderboardPanel, type LeaderboardStatus } from '../components/leaderboard/LeaderboardPanel';
import { CompletionModal } from '../components/modals/CompletionModal';

export default function App() {
  const auth = useAuth();
  const locked = auth.status !== 'signed-in';

  return (
    <>
      {/* key resets the grid and timer so the next account doesn't inherit them */}
      <Game key={auth.user?.did ?? 'signed-out'} user={auth.user} locked={locked} onLogout={auth.logout} />
      {locked && <LoginGate status={auth.status} onLogin={auth.login} error={auth.error} />}
    </>
  );
}

interface GameProps {
  user?: AuthUser;
  locked: boolean;
  onLogout: () => void;
}

function Game({ user, locked, onLogout }: GameProps) {
  const puzzle = EASY_PUZZLE;

  const [showModal, setShowModal] = useState(false);
  // Active side panel tab: 'clues' or 'leaderboard'
  const [activeTab, setActiveTab] = useState<Tab>('clues');
  // Frozen first completion score (purely in-memory, resets on browser refresh)
  const [userFirstScore, setUserFirstScore] = useState<number | null>(null);

  const [timerActive, setTimerActive] = useState(true);
  const timer = useTimer(timerActive && !locked);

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
  });

  const handleClueClick = (clue: Clue, dir: Direction) => {
    setActiveTab('clues');
    crossword.selectClue(clue, dir);
  };
  
  // Friend times stay hidden until the player finishes (ADR 0009), so fetch only then.
  // For now that is right after completion; #41 will wait until the result record is posted.
  const solved = userFirstScore !== null;
  const leaderboard = useLeaderboard({ did: user?.did, date: puzzle.date, enabled: solved });
  const leaderboardStatus: LeaderboardStatus =
    leaderboard.status === 'ready' || leaderboard.status === 'error' ? leaderboard.status : 'loading';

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
