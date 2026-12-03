import type { Puzzle } from './index.js';

export interface HealthResponse {
  ok: true;
}

/** All API failures return this envelope with an appropriate HTTP status. */
export interface ApiError {
  error: { code: string; message: string };
}

/** One solver on the friends leaderboard (shape agreed in #30). */
export interface LeaderboardEntry {
  did: string;
  handle: string;
  displayName?: string;
  avatar?: string;
  /** Time including penalties. */
  timeSeconds: number;
  /** Tied times share a rank: 1, 1, 3. */
  rank: number;
  isCurrentUser: boolean;
}

/** GET /api/leaderboard?did=&date= : solvers only, fastest first. */
export interface LeaderboardResponse {
  date: string;
  entries: LeaderboardEntry[];
}
/** GET /api/puzzle/today. Includes the solution: answers are checked client-side (ADR 0006). */
export type PuzzleResponse = Puzzle;

/** POST /api/results body: the AT URI of a result record the client has published. */
export interface IndexResultRequest {
  uri: string;
}

/** POST /api/results: the entry now in the index (same URI posted again returns the same entry). */
export interface IndexResultResponse {
  did: string;
  puzzleDate: string;
  puzzleId: string;
  timeSeconds: number;
  revealCount: number;
  checkCount: number;
  completedAt: string;
  uri: string;
  cid: string;
  indexedAt: string;
}
