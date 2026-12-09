// End-to-end: the whole daily flow from the MVP (README), as one player sees it (ADR 0012).
// Login is the mock (playwright.config.ts). A mock account has no repo or follows, so
// publishing and the leaderboard are answered here; the server smoke tests cover those APIs.
import { expect, test } from '@playwright/test';
import { answer, cell, letterAt, PUZZLE_DATE, timerSeconds, typeAt, whiteCells } from '../integration/helpers';

const PLAYER = 'did:plc:mock-tester.bsky.social';

test('a player logs in, solves the mini with help, and sees and shares their result', async ({ page, context }) => {
  // The real server serves the puzzle, pinned to the fixture's date so the answers are known.
  await page.route('**/api/puzzle/today', (route) =>
    route.continue({ url: `${route.request().url()}?date=${PUZZLE_DATE}` }));
  await page.route('**/api/results', (route) => route.fulfill({ json: {} }));
  await page.route('**/api/leaderboard*', (route) => route.fulfill({
    json: {
      date: PUZZLE_DATE,
      entries: [{ did: PLAYER, handle: 'tester.bsky.social', timeSeconds: 40, rank: 1, isCurrentUser: true }],
    },
  }));
  // Keep the share popup off the real Bluesky.
  await context.route('https://bsky.app/**', (route) => route.fulfill({ body: 'composer' }));

  await page.goto('/');

  // Logged out: the page is blurred behind a Bluesky login popup.
  const gate = page.getByRole('dialog', { name: 'Log in to play' });
  await expect(gate).toBeVisible();
  await page.getByLabel('Bluesky handle').fill('tester.bsky.social');
  await page.getByRole('button', { name: 'Log in with Bluesky' }).click();
  await expect(page.getByText('@tester.bsky.social')).toBeVisible();

  // The friends leaderboard stays hidden until the puzzle is finished.
  await expect(page.getByText('Solve the puzzle to see how your friends did')).toBeVisible();

  // Solve with one reveal (+10 s) and one check (+30 s).
  await cell(page, 0, 0).click();
  await page.getByRole('button', { name: 'Reveal square' }).click();
  await page.getByRole('button', { name: 'Check puzzle' }).click();
  const published = page.waitForRequest((request) =>
    request.method() === 'POST' && request.url().endsWith('/api/results'));
  for (const { row, col } of whiteCells.slice(1)) await typeAt(page, row, col, answer(row, col));
  await expect(letterAt(page, 0, 0)).toHaveText(answer(0, 0));

  // Finished: the result is published and the time includes both penalties.
  await expect(page.getByText('Puzzle Complete!')).toBeVisible();
  expect(await timerSeconds(page)).toBeGreaterThanOrEqual(40);
  await published;

  // The friends leaderboard comes from the API and includes this player.
  await expect(page.locator('.leaderboard-panel').getByText('@tester.bsky.social')).toBeVisible();

  // Sharing opens the Bluesky composer.
  const compose = page.waitForEvent('popup');
  await page.getByRole('link', { name: 'Share to Bluesky' }).click();
  await expect(await compose).toHaveURL(/bsky\.app\/intent\/compose\?text=/);
});
