import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlayPuzzle } from './App';
import { EASY_PUZZLE } from '../lib/puzzles/puzzleData';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Lets the auth check on mount finish, as it does in the browser (it is asynchronous). */
const settle = () => act(async () => {});

async function logIn(handle = 'tester.bsky.social') {
  await settle();
  fireEvent.change(screen.getByLabelText('Bluesky handle'), { target: { value: handle } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Log in with Bluesky' }));
  });
}

const page = (container: HTMLElement) => container.querySelector('.app-container')!;
const filledCells = (container: HTMLElement) =>
  [...container.querySelectorAll('.cell-letter')].filter((cell) => cell.textContent !== '');

describe('solver timer', () => {
  it('displays elapsed time with zero-padded seconds across a minute boundary', async () => {
    vi.useFakeTimers();
    render(<PlayPuzzle puzzle={EASY_PUZZLE} />);
    await logIn();

    expect(screen.getByText('0:00')).toBeTruthy();
    act(() => vi.advanceTimersByTime(65_000));
    expect(screen.getByText('1:05')).toBeTruthy();
  });

  it('does not run while the login gate is up', () => {
    vi.useFakeTimers();
    render(<PlayPuzzle puzzle={EASY_PUZZLE} />);

    act(() => vi.advanceTimersByTime(10_000));
    expect(screen.getByText('0:00')).toBeTruthy();
  });
});

describe('login gate', () => {
  it('blurs the page and shows the popup when signed out', async () => {
    const { container } = render(<PlayPuzzle puzzle={EASY_PUZZLE} />);
    await settle();

    expect(page(container).classList.contains('app-locked')).toBe(true);
    expect(page(container).hasAttribute('inert')).toBe(true);
    expect(screen.getByRole('dialog', { name: 'Log in to play' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Log in with Bluesky' })).toBeTruthy();
    expect(screen.getByText(/published publicly to your Bluesky account/)).toBeTruthy();
  });

  it('does not send keys to the grid while signed out', () => {
    const { container } = render(<PlayPuzzle puzzle={EASY_PUZZLE} />);

    fireEvent.keyDown(window, { key: 'a' });
    expect(filledCells(container)).toHaveLength(0);
  });

  it('shows the handle and unlocks the page after login', async () => {
    const { container } = render(<PlayPuzzle puzzle={EASY_PUZZLE} />);
    await logIn('tester.bsky.social');

    expect(screen.getByText('@tester.bsky.social')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(page(container).classList.contains('app-locked')).toBe(false);
    expect(page(container).hasAttribute('inert')).toBe(false);

    fireEvent.keyDown(window, { key: 'a' });
    expect(filledCells(container)).toHaveLength(1);
  });

  it('goes back to the gate and clears the grid on logout', async () => {
    const { container } = render(<PlayPuzzle puzzle={EASY_PUZZLE} />);
    await logIn();
    fireEvent.keyDown(window, { key: 'a' });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
    });

    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryByText('@tester.bsky.social')).toBeNull();
    expect(filledCells(container)).toHaveLength(0);
  });
});

describe('friends leaderboard', () => {
  const leaderboardTab = () => screen.getByRole('button', { name: /^👥 Friends Leaderboard/ });

  it('keeps friend times and your rank hidden before you finish', () => {
    render(<PlayPuzzle puzzle={EASY_PUZZLE} />);
    fireEvent.click(leaderboardTab());

    expect(screen.getByText('Solve the puzzle to see how your friends did')).toBeTruthy();
    expect(screen.queryByText('0:38')).toBeNull();
    expect(leaderboardTab().textContent).not.toContain('#');
  });

  it('shows only the solvers once you finish', () => {
    render(<PlayPuzzle puzzle={EASY_PUZZLE} />);
    fireEvent.click(screen.getByRole('button', { name: /Quick Fill/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Inspect Grid' }));
    fireEvent.click(leaderboardTab());

    expect(leaderboardTab().textContent).toContain('#2');
    expect(screen.getByText('@alice.bsky.social')).toBeTruthy();
    // elena hasn't solved, so she shouldn't be listed at all
    expect(screen.queryByText('@elena.bsky.social')).toBeNull();
    expect(screen.queryByText(/not played/i)).toBeNull();
  });
});
