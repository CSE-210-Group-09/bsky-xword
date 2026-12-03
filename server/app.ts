import express from 'express';
import type { ErrorRequestHandler } from 'express';
import path from 'node:path';
import type { ApiError, HealthResponse, IndexResultResponse, PuzzleResponse } from '../types/api.js';
import { AppViewError, type AppView } from '../lib/atproto/appview.js';
import { parseResultUri, RecordFetchError, type RecordFetcher } from '../lib/atproto/records.js';
import { validateResultRecord } from '../lib/atproto/result.js';
import type { ResultsDatabase } from '../lib/db/index.js';
import { RESULT_COLLECTION } from '../types/atproto.js';
import { isPuzzleDate } from '../lib/puzzles/parse.js';
import { OAUTH_SCOPE } from '../lib/atproto/scope.js';
import { pacificDate, PuzzleUnavailableError, type PuzzleSource } from '../lib/puzzles/today.js';
import { buildLeaderboard } from './leaderboard.js';

// did:plc:… or did:web:… (W3C DID syntax, bounded so junk never reaches the AppView).
const DID_PATTERN = /^did:[a-z]+:[a-zA-Z0-9._:%-]{1,2000}$/;

const sendError = (res: express.Response, status: number, code: string, message: string) => {
  res.status(status).json({ error: { code, message } } satisfies ApiError);
};

export interface AppOptions {
  production?: boolean;
  staticDir?: string;
  /** Public origin of the app, e.g. https://xword.example.com; serves /client-metadata.json when set. */
  publicUrl?: string;
  /** Results index; the leaderboard returns 503 without it. */
  database?: ResultsDatabase;
  /** Bluesky AppView for follow lists and profiles. */
  appView?: AppView;
  /** Reads result records from players' PDSes; POST /api/results returns 503 without it. */
  records?: RecordFetcher;
  /** Supplies daily puzzles; GET /api/puzzle/today returns 404 when omitted. */
  puzzles?: PuzzleSource;
  /** Clock for "today"; injectable so tests can pin the time. */
  now?: () => Date;
}

export function createApp({
  production = false, staticDir = path.resolve('dist'), publicUrl, database, appView, records, puzzles, now = () => new Date(),
}: AppOptions = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));
  if (publicUrl) {
    // OAuth client metadata for production (ADR 0011). Its URL is the client ID,
    // so it must be served from the app's public origin over HTTPS.
    app.get('/client-metadata.json', (_req, res) => {
      res.json(oauthClientMetadata(publicUrl));
    });
  }
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true } satisfies HealthResponse);
  });
  app.get('/api/puzzle/today', async (req, res, next) => {
    // ?date= lets developers load another day's file; production always uses today.
    const override = production ? undefined : req.query.date;
    if (override !== undefined && (typeof override !== 'string' || !isPuzzleDate(override))) {
      return sendError(res, 400, 'INVALID_DATE', 'date must be a real YYYY-MM-DD date');
    }
    const date = override ?? pacificDate(now());
    try {
      if (!puzzles) throw new PuzzleUnavailableError('missing', date);
      res.json(await puzzles.getPuzzleForDate(date) satisfies PuzzleResponse);
    } catch (error) {
      if (!(error instanceof PuzzleUnavailableError)) return next(error);
      if (error.reason === 'invalid') console.error(`Invalid puzzle file for ${date}:`, error.cause);
      sendError(res, 404, 'PUZZLE_NOT_FOUND', `No puzzle is available for ${date}`);
    }
  });
  app.get('/api/leaderboard', async (req, res, next) => {
    const { did, date } = req.query;
    if (typeof did !== 'string' || !DID_PATTERN.test(did)) {
      return sendError(res, 400, 'INVALID_DID', 'did must be a DID such as did:plc:…');
    }
    if (typeof date !== 'string' || !isPuzzleDate(date)) {
      return sendError(res, 400, 'INVALID_DATE', 'date must be a real YYYY-MM-DD date');
    }
    if (!database || !appView) return sendError(res, 503, 'UNAVAILABLE', 'Leaderboard is not configured');
    try {
      res.json(await buildLeaderboard({ did, date, appView, database }));
    } catch (error) {
      if (!(error instanceof AppViewError)) return next(error);
      // 400 from getFollows means the AppView doesn't know this account.
      if (error.status === 400) return sendError(res, 404, 'ACCOUNT_NOT_FOUND', 'No Bluesky account found for that DID');
      console.error('Leaderboard AppView request failed:', error);
      sendError(res, 502, 'UPSTREAM_ERROR', 'Could not load follows from Bluesky');
    }
  });
  app.post('/api/results', async (req, res, next) => {
    const uri = req.body?.uri;
    const parsed = typeof uri === 'string' ? parseResultUri(uri) : null;
    if (!parsed) {
      return sendError(res, 400, 'INVALID_URI',
        `uri must look like at://<did>/${RESULT_COLLECTION}/<YYYY-MM-DD>`);
    }
    if (!database || !records || !puzzles) return sendError(res, 503, 'UNAVAILABLE', 'Results are not configured');
    try {
      // The record comes from the player's own repo, so only they could have written it.
      const fetched = await records.getResultRecord(parsed);
      const validation = validateResultRecord(fetched.value);
      if (!validation.success) {
        return sendError(res, 422, 'INVALID_RECORD', validation.errors.join('; '));
      }
      const record = validation.value;
      if (record.puzzleDate !== parsed.rkey) {
        return sendError(res, 422, 'INVALID_RECORD', 'puzzleDate must match the record key');
      }
      const puzzle = await puzzles.getPuzzleForDate(record.puzzleDate);
      if (puzzle.id !== record.puzzleId) {
        return sendError(res, 422, 'UNKNOWN_PUZZLE', `puzzleId does not match the puzzle for ${record.puzzleDate}`);
      }
      const { puzzleDate, puzzleId, timeSeconds, revealCount, checkCount, completedAt } = record;
      res.json(database.upsertResult({
        did: parsed.did, puzzleDate, puzzleId, timeSeconds, revealCount, checkCount, completedAt,
        uri: uri as string, cid: fetched.cid,
      }) satisfies IndexResultResponse);
    } catch (error) {
      if (error instanceof PuzzleUnavailableError && error.reason === 'missing') {
        return sendError(res, 422, 'UNKNOWN_PUZZLE', `No puzzle exists for the record's puzzleDate`);
      }
      if (!(error instanceof RecordFetchError)) return next(error);
      if (error.kind === 'not-found') return sendError(res, 404, 'RECORD_NOT_FOUND', error.message);
      console.error('Result record fetch failed:', error);
      sendError(res, 502, 'UPSTREAM_ERROR', 'Could not read the record from the PDS');
    }
  });
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'API endpoint not found' } } satisfies ApiError);
  });
  if (production) {
    app.use(express.static(staticDir));
    app.get('/{*path}', (req, res, next) => {
      // Missing assets must not receive an HTML success response.
      if (path.extname(req.path) || !req.accepts('html')) return next();
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }
  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Resource not found' } } satisfies ApiError);
  });
  const handleError: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error);

    let status = 500;
    let code = 'INTERNAL_ERROR';
    let message = 'Internal server error';
    if (error?.type === 'entity.parse.failed') {
      status = 400;
      code = 'INVALID_JSON';
      message = 'Invalid JSON body';
    } else if (error?.type === 'entity.too.large') {
      status = 413;
      code = 'PAYLOAD_TOO_LARGE';
      message = 'Request body too large';
    } else if (Number.isInteger(error?.status) && error.status >= 400 && error.status < 500) {
      status = error.status;
      code = 'BAD_REQUEST';
      message = 'Bad request';
    } else {
      console.error(error);
    }
    res.status(status).json({ error: { code, message } } satisfies ApiError);
  };
  app.use(handleError);
  return app;
}

/** The public OAuth client document; must match what the browser client expects (ADR 0011). */
export function oauthClientMetadata(publicUrl: string) {
  const origin = new URL(publicUrl).origin;
  return {
    client_id: `${origin}/client-metadata.json`,
    client_name: 'Bluesky Xword',
    client_uri: origin,
    redirect_uris: [`${origin}/`],
    scope: OAUTH_SCOPE,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    application_type: 'web',
    dpop_bound_access_tokens: true,
  };
}
