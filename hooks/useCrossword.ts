import { useEffect, useState } from 'react';
import type { CellPosition, Clue, Direction, Puzzle } from '../types';
import {
  adjacentClue, emptyGrid, emptyMarks, entryCell, findActiveClue, firstWhiteCell, isBlack, isSolved, nextCell,
  prevCell, setMark,
} from '../lib/puzzles/grid';
import type { SavedProgress } from '../lib/puzzles/progress';
import { CHECK_PENALTY_SECONDS, REVEAL_PENALTY_SECONDS } from './useTimer';

interface Options {
  /** Ignore key presses, e.g. while the completion modal is open. */
  disabled: boolean;
  /** Called when the grid is solved; `assisted` is true for auto-fill. */
  onComplete: (assisted: boolean) => void;
  /** Called with the seconds to add when the player reveals a square or checks the puzzle. */
  onPenalty?: (seconds: number) => void;
  /** Saved state to start from instead of an empty grid (ADR 0013). */
  initial?: Pick<SavedProgress, 'grid' | 'revealed' | 'incorrect' | 'revealCount' | 'checkCount' | 'completed'>;
}

/** Grid state, selection, direction, keyboard handling and completion detection. */
export function useCrossword(puzzle: Puzzle, { disabled, onComplete, onPenalty, initial }: Options) {
  const size = puzzle.size;

  // Grid state: size x size array of strings (empty string for unfilled)
  const [grid, setGrid] = useState<string[][]>(() => initial?.grid ?? emptyGrid(size));

  // Selected cell & direction
  const [selectedCell, setSelectedCell] = useState<CellPosition>(() => firstWhiteCell(puzzle));
  const [direction, setDirection] = useState<Direction>('across');

  // Revealed cells show their answer and can't be changed (ADR 0008: +10s each)
  const [revealed, setRevealed] = useState<boolean[][]>(() => initial?.revealed ?? emptyMarks(size));
  const [revealCount, setRevealCount] = useState(initial?.revealCount ?? 0);

  // Wrong letters found by the last check (ADR 0008: +30s per check); a mark clears on edit
  const [incorrect, setIncorrect] = useState<boolean[][]>(() => initial?.incorrect ?? emptyMarks(size));
  const [checkCount, setCheckCount] = useState(initial?.checkCount ?? 0);

  const [isCompleted, setIsCompleted] = useState(initial?.completed ?? false);
  // Not read yet; reserved for marking assisted solves on the leaderboard.
  const [isAssisted, setIsAssisted] = useState(false);

  // Find active clue based on selected cell & direction
  const activeClue = findActiveClue(puzzle, selectedCell, direction);

  // Keyboard navigation & typing
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (disabled) return;

      const { row, col } = selectedCell;

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        let c = col + 1;
        while (c < size && isBlack(puzzle, row, c)) c++;
        if (c < size) setSelectedCell({ row, col: c });
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        let c = col - 1;
        while (c >= 0 && isBlack(puzzle, row, c)) c--;
        if (c >= 0) setSelectedCell({ row, col: c });
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        let r = row + 1;
        while (r < size && isBlack(puzzle, r, col)) r++;
        if (r < size) setSelectedCell({ row: r, col });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        let r = row - 1;
        while (r >= 0 && isBlack(puzzle, r, col)) r--;
        if (r >= 0) setSelectedCell({ row: r, col });
      } else if (e.key === ' ') {
        e.preventDefault();
        setDirection((prev) => (prev === 'across' ? 'down' : 'across'));
      } else if (e.key === 'Tab') {
        e.preventDefault();
        const current = findActiveClue(puzzle, selectedCell, direction);
        if (!current) return;
        const target = adjacentClue(puzzle, current, direction, grid, e.shiftKey ? -1 : 1);
        setDirection(target.direction);
        setSelectedCell(entryCell(target.clue, target.direction, grid));
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        if (isCompleted) return; // one attempt (ADR 0008): a finished grid is locked
        const currentLetter = grid[row][col];
        if (revealed[row][col]) {
          setSelectedCell(prevCell(puzzle, selectedCell, direction));
        } else if (currentLetter !== '') {
          const newGrid = grid.map((rArr, rIdx) =>
            rArr.map((val, cIdx) => (rIdx === row && cIdx === col ? '' : val))
          );
          setGrid(newGrid);
          setIncorrect(setMark(incorrect, row, col, false));
        } else {
          const prev = prevCell(puzzle, selectedCell, direction);
          if (revealed[prev.row][prev.col]) {
            setSelectedCell(prev);
            return;
          }
          const newGrid = grid.map((rArr, rIdx) =>
            rArr.map((val, cIdx) => (rIdx === prev.row && cIdx === prev.col ? '' : val))
          );
          setGrid(newGrid);
          setIncorrect(setMark(incorrect, prev.row, prev.col, false));
          setSelectedCell(prev);
        }
      } else if (/^[a-zA-Z]$/.test(e.key)) {
        e.preventDefault();
        if (isCompleted) return;
        if (revealed[row][col]) {
          setSelectedCell(nextCell(puzzle, selectedCell, direction));
          return;
        }
        const char = e.key.toUpperCase();
        const newGrid = grid.map((rArr, rIdx) =>
          rArr.map((val, cIdx) => (rIdx === row && cIdx === col ? char : val))
        );
        setGrid(newGrid);
        setIncorrect(setMark(incorrect, row, col, false));

        // Check if finished
        if (isSolved(puzzle, newGrid)) {
          setIsCompleted(true);
          onComplete(false);
        } else {
          setSelectedCell(nextCell(puzzle, selectedCell, direction));
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [puzzle, selectedCell, direction, grid, revealed, incorrect, isCompleted, size, disabled, onComplete]);

  // Cell click: select it, or toggle direction if already selected
  const selectCell = (r: number, c: number) => {
    if (isBlack(puzzle, r, c)) return;
    if (selectedCell.row === r && selectedCell.col === c) {
      setDirection((prev) => (prev === 'across' ? 'down' : 'across'));
    } else {
      setSelectedCell({ row: r, col: c });
    }
  };

  // Clue click: jump to the word's first empty cell
  const selectClue = (clue: Clue, dir: Direction) => {
    setDirection(dir);
    setSelectedCell(entryCell(clue, dir, grid));
  };

  // Reveal the selected cell's answer. A cell already revealed costs nothing.
  const revealCell = () => {
    const { row, col } = selectedCell;
    if (disabled || isCompleted || isBlack(puzzle, row, col) || revealed[row][col]) return;
    const newGrid = grid.map((rArr, rIdx) =>
      rArr.map((val, cIdx) => (rIdx === row && cIdx === col ? puzzle.solution[row][col] : val))
    );
    setGrid(newGrid);
    setRevealed(setMark(revealed, row, col, true));
    setIncorrect(setMark(incorrect, row, col, false));
    setRevealCount((prev) => prev + 1);
    onPenalty?.(REVEAL_PENALTY_SECONDS);
    if (isSolved(puzzle, newGrid)) {
      setIsCompleted(true);
      onComplete(false);
    }
  };

  // Check the whole puzzle: mark every filled-in wrong letter. Each check costs the penalty.
  const checkPuzzle = () => {
    if (disabled || isCompleted) return;
    setIncorrect(grid.map((rArr, r) =>
      rArr.map((val, c) => val !== '' && val.toUpperCase() !== puzzle.solution[r][c].toUpperCase())
    ));
    setCheckCount((prev) => prev + 1);
    onPenalty?.(CHECK_PENALTY_SECONDS);
  };

  // Quick Auto-Fill for testing
  const autoFill = () => {
    const solved = puzzle.solution.map((row) =>
      row.map((cell) => (cell === '#' ? '' : cell))
    );
    setGrid(solved);
    setIsAssisted(true);
    setIsCompleted(true);
    onComplete(true);
  };


  return {
    grid,
    revealed,
    revealCount,
    incorrect,
    checkCount,
    selectedCell,
    direction,
    activeClue,
    isCompleted,
    isAssisted,
    selectCell,
    selectClue,
    revealCell,
    checkPuzzle,
    autoFill,
  };
}
