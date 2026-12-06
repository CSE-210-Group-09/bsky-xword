// Task #41: publish the result when the player finishes.
// Playwright logs in through the mock (#76), which has no real Bluesky account, so the
// repo write is faked in the app. These tests stub POST /api/results and check what the
// browser sends and shows. Checks with real accounts stay manual (ADR 0012).
import { expect, test, type Page } from '@playwright/test';
import { answer, logInIfAsked, PUZZLE_DATE, startFreshPuzzle, typeAt, whiteCells } from './helpers';

const PLAYER = 'did:plc:mock-tester.bsky.social';
const URI = `at://${PLAYER}/io.github.cse-210-group-09.xword.result/${PUZZLE_DATE}`;
const serverError = { status: 502, json: { error: { code: 'UPSTREAM_ERROR', message: 'nope' } } };

/** Type every answer, then close the completion popup to see the page behind it. */
async function finishPuzzle(page: Page) {
  for (const { row, col } of whiteCells) await typeAt(page, row, col, answer(row, col));
  await expect(page.getByText('Puzzle Complete!')).toBeVisible();
  await page.getByRole('button', { name: 'Inspect Grid' }).click();
}

test.describe('publishing the result (#41)', () => {
  test('finishing sends the record URI to the server and shows it was published', async ({ page }) => {
    const posted: unknown[] = [];
    await page.route('**/api/results', (route) => {
      posted.push(route.request().postDataJSON());
      return route.fulfill({ json: {} });
    });
    await startFreshPuzzle(page);
    await finishPuzzle(page);

    await expect(page.getByText(/Result published/)).toBeVisible();
    expect(posted).toEqual([{ uri: URI }]);
  });

  test('a server failure shows Retry, and Retry publishes', async ({ page }) => {
    let fail = true;
    await page.route('**/api/results', (route) => (fail ? route.fulfill(serverError) : route.fulfill({ json: {} })));
    await startFreshPuzzle(page);
    await finishPuzzle(page);

    await expect(page.getByText(/Couldn't publish your result/)).toBeVisible();
    fail = false;
    await page.locator('.publish-failed').getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByText(/Result published/)).toBeVisible();
  });

  test('a reload after a failure publishes the saved result without solving again', async ({ page }) => {
    let fail = true;
    const posted: unknown[] = [];
    await page.route('**/api/results', (route) => {
      posted.push(route.request().postDataJSON());
      return fail ? route.fulfill(serverError) : route.fulfill({ json: {} });
    });
    await startFreshPuzzle(page);
    await finishPuzzle(page);
    await expect(page.getByText(/Couldn't publish your result/)).toBeVisible();

    fail = false;
    await page.reload();
    await logInIfAsked(page);

    await expect(page.getByText(/Result published/)).toBeVisible();
    expect(posted).toEqual([{ uri: URI }, { uri: URI }]);
  });
});
