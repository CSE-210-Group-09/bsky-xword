import { RESULT_COLLECTION } from '../../types/atproto.js';
import { isPuzzleDate } from '../puzzles/parse.js';

/** A parsed `at://<did>/<collection>/<rkey>` URI for a result record. */
export interface ResultUri {
  did: string;
  rkey: string;
}

/** A record as read from the owner's PDS. */
export interface FetchedRecord {
  value: unknown;
  cid: string;
}

/** Reads a result record from the PDS that hosts the DID's repo. */
export interface RecordFetcher {
  /** Resolves the record or rejects with RecordFetchError. */
  getResultRecord(uri: ResultUri): Promise<FetchedRecord>;
}

/** `not-found`: the DID or record does not exist. `unavailable`: PDS or DID host failed. */
export class RecordFetchError extends Error {
  constructor(readonly kind: 'not-found' | 'unavailable', message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'RecordFetchError';
  }
}

// did:plc:… or did:web:… (W3C DID syntax, bounded so junk never reaches a network call).
const DID_PATTERN = /^did:[a-z]+:[a-zA-Z0-9._:%-]{1,2000}$/;

export const isDid = (value: string) => DID_PATTERN.test(value);

/** Accepts only `at://<did>/<RESULT_COLLECTION>/<YYYY-MM-DD>`; returns null otherwise. */
export function parseResultUri(uri: string): ResultUri | null {
  const match = /^at:\/\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(uri);
  if (!match) return null;
  const [, did, collection, rkey] = match;
  if (!isDid(did) || collection !== RESULT_COLLECTION || !isPuzzleDate(rkey)) return null;
  return { did, rkey };
}

export const PLC_DIRECTORY_URL = 'https://plc.directory';
const MAX_RESPONSE_BYTES = 256 * 1024;

interface RecordFetcherOptions {
  plcUrl?: string;
  /** Injectable for tests. */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** The PDS URL comes from a DID document anyone can publish, so only public https hosts are allowed. */
function isPublicHttpsUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const host = url.hostname.replace(/\.$/, ''); // "localhost." is the same host as "localhost"
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  // IP literals (v4 and v6), localhost and internal-only suffixes never host a public PDS.
  if (host.includes(':') || /^[\d.]+$/.test(host) || !host.includes('.')) return false;
  return !/\.(local|localhost|internal|lan|home|corp)$/.test(host);
}

/** Resolves DIDs (did:plc via the PLC directory, did:web via .well-known) and reads records from the PDS. */
export function createRecordFetcher({
  plcUrl = PLC_DIRECTORY_URL, fetch: fetchFn = fetch, timeoutMs = 10_000,
}: RecordFetcherOptions = {}): RecordFetcher {
  async function getJson(url: string, what: string, notFoundStatuses: readonly number[] = [404]): Promise<unknown> {
    let response: Response;
    try {
      // redirect: 'error' stops a public host from bouncing us to an internal address.
      response = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
    } catch (error) {
      throw new RecordFetchError('unavailable', `${what} request failed`, { cause: error });
    }
    if (!response.ok) {
      if (notFoundStatuses.includes(response.status)) {
        // A PDS reports a missing record as HTTP 400 with error "RecordNotFound".
        const body = await readJson(response).catch(() => undefined) as { error?: unknown } | undefined;
        if (response.status !== 400 || body?.error === 'RecordNotFound') {
          throw new RecordFetchError('not-found', `${what} not found`);
        }
      }
      throw new RecordFetchError('unavailable', `${what} returned HTTP ${response.status}`);
    }
    try {
      return await readJson(response);
    } catch (error) {
      throw new RecordFetchError('unavailable', `${what} returned an unreadable body`, { cause: error });
    }
  }

  async function readJson(response: Response): Promise<unknown> {
    const reader = response.body?.getReader();
    if (!reader) throw new Error('empty body');
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error('response too large');
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }

  async function resolvePds(did: string): Promise<string> {
    let docUrl: string;
    if (did.startsWith('did:plc:')) {
      docUrl = `${plcUrl}/${did}`;
    } else if (did.startsWith('did:web:')) {
      // Only bare hostnames: no ports or paths, which keeps the fetch target predictable.
      const host = did.slice('did:web:'.length);
      if (!/^[a-z0-9.-]+$/i.test(host) || !isPublicHttpsUrl(`https://${host}`)) {
        throw new RecordFetchError('not-found', `${did} cannot be resolved`);
      }
      docUrl = `https://${host}/.well-known/did.json`;
    } else {
      throw new RecordFetchError('not-found', `${did} uses an unsupported DID method`);
    }

    const doc = await getJson(docUrl, 'DID document') as { id?: unknown; service?: unknown } | null;
    if (doc?.id !== did) throw new RecordFetchError('unavailable', 'DID document does not match the DID');
    const services = Array.isArray(doc.service) ? doc.service as { id?: unknown; serviceEndpoint?: unknown }[] : [];
    const pds = services.find(s => s?.id === '#atproto_pds' || s?.id === `${did}#atproto_pds`)?.serviceEndpoint;
    if (typeof pds !== 'string' || !isPublicHttpsUrl(pds)) {
      throw new RecordFetchError('unavailable', 'DID document has no usable PDS endpoint');
    }
    return new URL(pds).origin;
  }

  return {
    async getResultRecord({ did, rkey }) {
      const pds = await resolvePds(did);
      const params = new URLSearchParams({ repo: did, collection: RESULT_COLLECTION, rkey });
      const body = await getJson(`${pds}/xrpc/com.atproto.repo.getRecord?${params}`, 'Record', [400, 404]) as
        { value?: unknown; cid?: unknown } | null;
      if (typeof body?.cid !== 'string' || body.value === undefined) {
        throw new RecordFetchError('unavailable', 'PDS returned a malformed record response');
      }
      return { value: body.value, cid: body.cid };
    },
  };
}
