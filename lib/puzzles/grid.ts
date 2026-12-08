import type { CellPosition, Clue, Direction, Puzzle } from '../../types';

/** A size x size grid of empty strings. */
export function emptyGrid(size: number): string[][] {
  return Array(size).fill(null).map(() => Array(size).fill(''));
}

/** A size x size grid of false, for per-cell marks such as revealed cells. */
export function emptyMarks(size: number): boolean[][] {
  return Array(size).fill(null).map(() => Array(size).fill(false));
}

/** A copy of the marks with one cell set to the value. */
export function setMark(marks: boolean[][], r: number, c: number, value: boolean): boolean[][] {
  return marks.map((rArr, rIdx) => rArr.map((val, cIdx) => (rIdx === r && cIdx === c ? value : val)));
}

/** True for black squares and for anything outside the grid. */
export function isBlack(puzzle: Puzzle, r: number, c: number): boolean {
  if (r < 0 || r >= puzzle.size || c < 0 || c >= puzzle.size) return true;
  return puzzle.solution[r][c] === '#';
}

/** The first white cell in reading order, so the starting selection is never a black square. */
export function firstWhiteCell(puzzle: Puzzle): CellPosition {
  for (let r = 0; r < puzzle.size; r++) {
    for (let c = 0; c < puzzle.size; c++) {
      if (!isBlack(puzzle, r, c)) return { row: r, col: c };
    }
  }
  return { row: 0, col: 0 };
}

/** True when every white cell matches the solution (case-insensitive). */
export function isSolved(puzzle: Puzzle, grid: string[][]): boolean {
  for (let r = 0; r < puzzle.size; r++) {
    for (let c = 0; c < puzzle.size; c++) {
      if (!isBlack(puzzle, r, c)) {
        if (grid[r][c].toUpperCase() !== puzzle.solution[r][c].toUpperCase()) {
          return false;
        }
      }
    }
  }
  return true;
}

/** Next white cell in the direction, or the same cell if there is none. */
export function nextCell(puzzle: Puzzle, { row, col }: CellPosition, dir: Direction): CellPosition {
  let r = row;
  let c = col;
  if (dir === 'across') {
    c += 1;
    while (c < puzzle.size && isBlack(puzzle, r, c)) c += 1;
    if (c < puzzle.size) return { row: r, col: c };
  } else {
    r += 1;
    while (r < puzzle.size && isBlack(puzzle, r, c)) r += 1;
    if (r < puzzle.size) return { row: r, col: c };
  }
  return { row, col };
}

/** Previous white cell in the direction, or the same cell if there is none. */
export function prevCell(puzzle: Puzzle, { row, col }: CellPosition, dir: Direction): CellPosition {
  let r = row;
  let c = col;
  if (dir === 'across') {
    c -= 1;
    while (c >= 0 && isBlack(puzzle, r, c)) c -= 1;
    if (c >= 0) return { row: r, col: c };
  } else {
    r -= 1;
    while (r >= 0 && isBlack(puzzle, r, c)) r -= 1;
    if (r >= 0) return { row: r, col: c };
  }
  return { row, col };
}

/** True when the cell lies inside the clue's word. */
export function isCellInClue(clue: Clue, dir: Direction, r: number, c: number): boolean {
  if (dir === 'across') {
    return r === clue.row && c >= clue.col && c < clue.col + clue.length;
  }
  return c === clue.col && r >= clue.row && r < clue.row + clue.length;
}

/** The clue containing the cell in the direction, falling back to the first clue. */
export function findActiveClue(puzzle: Puzzle, cell: CellPosition, dir: Direction): Clue | undefined {
  const list = puzzle.clues[dir];
  return list.find((clue) => isCellInClue(clue, dir, cell.row, cell.col)) || list[0];
}

/** The word's cells, from its first square to its last. */
function clueCells(clue: Clue, dir: Direction): CellPosition[] {
  return Array.from({ length: clue.length }, (_, i) =>
    dir === 'across' ? { row: clue.row, col: clue.col + i } : { row: clue.row + i, col: clue.col });
}

/** Where the cursor goes on moving to a word: its first empty square, or its first square if full. */
export function entryCell(clue: Clue, dir: Direction, grid: string[][]): CellPosition {
  const cells = clueCells(clue, dir);
  return cells.find(({ row, col }) => grid[row][col] === '') ?? cells[0];
}

/**
 * The word `step` places along the clue list (1 forward, -1 back), running Across then Down
 * and wrapping around. Full words are skipped unless every word is full.
 */
export function adjacentClue(
  puzzle: Puzzle, clue: Clue, dir: Direction, grid: string[][], step: 1 | -1,
): { clue: Clue; direction: Direction } {
  const words = (['across', 'down'] as const).flatMap((direction) =>
    puzzle.clues[direction].map((c) => ({ clue: c, direction })));
  const start = words.findIndex((word) => word.direction === dir && word.clue.number === clue.number);
  const wordAt = (offset: number) => words[(start + step * offset + words.length) % words.length];

  for (let offset = 1; offset <= words.length; offset++) {
    const word = wordAt(offset);
    if (clueCells(word.clue, word.direction).some(({ row, col }) => grid[row][col] === '')) return word;
  }
  return wordAt(1);
}
