/** The only collection the app writes to (ADR 0005). */
export const RESULT_COLLECTION = 'io.github.cse-210-group-09.xword.result';

/**
 * Narrowest OAuth scope that works (ADR 0011): create result records, nothing else.
 * Shared by the browser client and the server's client-metadata.json. Changing it
 * means existing sessions keep the old scope until the player signs in again.
 */
export const OAUTH_SCOPE = `atproto repo:${RESULT_COLLECTION}?action=create`;
