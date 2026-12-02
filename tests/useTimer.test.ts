import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHECK_PENALTY_SECONDS,
  REVEAL_PENALTY_SECONDS,
  useTimer,
} from '../hooks/useTimer';

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', {
    value: state,
    writable: true,
    configurable: true,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('useTimer hook', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(document, 'visibilityState', {
      value: 'visible',
      writable: true,
      configurable: true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('ticks once per second when running', () => {
    const { result } = renderHook(() => useTimer(true));

    expect(result.current.elapsedSeconds).toBe(0);
    expect(result.current.displayedSeconds).toBe(0);

    act(() => {
      vi.advanceTimersByTime(3000);
    });

    expect(result.current.elapsedSeconds).toBe(3);
    expect(result.current.displayedSeconds).toBe(3);
    expect(result.current.secondsElapsed).toBe(3);
  });

  it('stops ticking when running is false (completion)', () => {
    const { result, rerender } = renderHook(({ running }) => useTimer(running), {
      initialProps: { running: true },
    });

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current.elapsedSeconds).toBe(5);

    // Stop timer on completion
    rerender({ running: false });

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current.elapsedSeconds).toBe(5);
  });

  it('adds penalties and includes them in displayed time', () => {
    const { result } = renderHook(() => useTimer(true));

    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(result.current.elapsedSeconds).toBe(4);
    expect(result.current.penaltySeconds).toBe(0);
    expect(result.current.displayedSeconds).toBe(4);
    expect(result.current.penaltyCount).toBe(0);

    // Add reveal penalty
    act(() => {
      result.current.addPenalty(REVEAL_PENALTY_SECONDS);
    });
    expect(result.current.penaltySeconds).toBe(10);
    expect(result.current.displayedSeconds).toBe(14);
    expect(result.current.recentPenalty).toBe(10);
    expect(result.current.penaltyCount).toBe(1);

    // Add check penalty
    act(() => {
      result.current.addPenalty(CHECK_PENALTY_SECONDS);
    });
    expect(result.current.penaltySeconds).toBe(40);
    expect(result.current.displayedSeconds).toBe(44);
    expect(result.current.recentPenalty).toBe(30);
    expect(result.current.penaltyCount).toBe(2);

    // Fast-forward past recent penalty timeout (1500ms)
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(result.current.recentPenalty).toBeNull();
  });

  it('increments penaltyCount and extends recentPenalty duration on consecutive identical penalties', () => {
    const { result } = renderHook(() => useTimer(true));

    act(() => {
      result.current.addPenalty(REVEAL_PENALTY_SECONDS);
    });
    expect(result.current.penaltyCount).toBe(1);
    expect(result.current.recentPenalty).toBe(10);

    // Advance 1s, then trigger another +10s penalty
    act(() => {
      vi.advanceTimersByTime(1000);
      result.current.addPenalty(REVEAL_PENALTY_SECONDS);
    });
    expect(result.current.penaltyCount).toBe(2);
    expect(result.current.recentPenalty).toBe(10);
    expect(result.current.penaltySeconds).toBe(20);

    // After another 600ms (1600ms since first, 600ms since second), it should still show
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(result.current.recentPenalty).toBe(10);

    // After remaining 900ms (1500ms since second), it clears
    act(() => {
      vi.advanceTimersByTime(900);
    });
    expect(result.current.recentPenalty).toBeNull();
  });

  it('pauses when tab is hidden and resumes when visible (Page Visibility API)', () => {
    const { result } = renderHook(() => useTimer(true));

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current.elapsedSeconds).toBe(5);

    // Tab is hidden (e.g. user switches tabs)
    act(() => {
      setVisibility('hidden');
    });

    // Advance 30 seconds while tab is hidden
    act(() => {
      vi.advanceTimersByTime(30000);
    });

    // Switching tabs for 30s must NOT add 30s
    expect(result.current.elapsedSeconds).toBe(5);
    expect(result.current.displayedSeconds).toBe(5);

    // Tab becomes visible again
    act(() => {
      setVisibility('visible');
    });

    // Advance another 5 seconds
    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(result.current.elapsedSeconds).toBe(10);
    expect(result.current.displayedSeconds).toBe(10);
  });

  it('preserves partial seconds across visibility pauses (4.5s visible with long hidden gaps -> 4s)', () => {
    const { result } = renderHook(() => useTimer(true));

    for (let i = 0; i < 5; i++) {
      act(() => {
        vi.advanceTimersByTime(900);
        setVisibility('hidden');
      });
      act(() => {
        vi.advanceTimersByTime(30000);
        setVisibility('visible');
      });
    }

    expect(result.current.elapsedSeconds).toBe(4);
    expect(result.current.displayedSeconds).toBe(4);
  });

  it('supports initial elapsed and penalties for persistence restore', () => {
    const { result } = renderHook(() =>
      useTimer({
        running: true,
        initialElapsed: 45,
        initialPenalties: 20,
      })
    );

    expect(result.current.elapsedSeconds).toBe(45);
    expect(result.current.penaltySeconds).toBe(20);
    expect(result.current.displayedSeconds).toBe(65);

    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(result.current.elapsedSeconds).toBe(47);
    expect(result.current.displayedSeconds).toBe(67);
  });

  it('getTotalSeconds includes a penalty added earlier in the same event', () => {
    const { result } = renderHook(() => useTimer(true));
    act(() => {
      vi.advanceTimersByTime(3000);
    });

    let total = -1;
    act(() => {
      result.current.addPenalty(REVEAL_PENALTY_SECONDS);
      total = result.current.getTotalSeconds();
    });

    expect(total).toBe(3 + REVEAL_PENALTY_SECONDS);
  });

  it('getTotalSeconds starts from the initial values', () => {
    const { result } = renderHook(() => useTimer({ running: false, initialElapsed: 5, initialPenalties: 30 }));
    expect(result.current.getTotalSeconds()).toBe(35);
  });

  it('getTotalSeconds includes unflushed whole seconds after a tab switch', () => {
    const { result, rerender } = renderHook(({ running }) => useTimer(running), {
      initialProps: { running: true },
    });

    // Run 900ms, pause, resume, then run 150ms (crosses 1s before the 250ms flush fires)
    act(() => {
      vi.advanceTimersByTime(900);
      setVisibility('hidden');
    });
    act(() => {
      vi.advanceTimersByTime(5000);
      setVisibility('visible');
    });
    act(() => {
      vi.advanceTimersByTime(150);
    });

    const completionTotal = result.current.getTotalSeconds();
    rerender({ running: false });

    expect(completionTotal).toBe(1);
    expect(result.current.displayedSeconds).toBe(1);
    expect(result.current.getTotalSeconds()).toBe(1);
  });

  it('getTotalSeconds does not count hidden time while paused', () => {
    const { result } = renderHook(() => useTimer(true));

    act(() => {
      vi.advanceTimersByTime(900);
      setVisibility('hidden');
    });
    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(result.current.getTotalSeconds()).toBe(0);
  });
});
