import { useEffect, useState, useCallback, useRef } from 'react';

export const REVEAL_PENALTY_SECONDS = 10;
export const CHECK_PENALTY_SECONDS = 30;

export interface UseTimerOptions {
  running?: boolean;
  initialElapsed?: number;
  initialPenalties?: number;
}

export interface UseTimerReturn {
  elapsedSeconds: number;
  penaltySeconds: number;
  displayedSeconds: number;
  secondsElapsed: number; // Alias for displayedSeconds for backwards compatibility
  recentPenalty: number | null;
  /** Counts penalties, so the badge can remount and replay its animation on each one. */
  penaltyCount: number;
  addPenalty: (seconds: number) => void;
  /** Elapsed plus penalty seconds, current even before React re-renders. */
  getTotalSeconds: () => number;
}

/**
 * Timer hook supporting penalties and Page Visibility API pausing.
 * Pauses when tab is hidden, resumes when visible, and stops when running is false.
 */
export function useTimer(optionsOrRunning: boolean | UseTimerOptions = true): UseTimerReturn {
  const options = typeof optionsOrRunning === 'boolean'
    ? { running: optionsOrRunning }
    : optionsOrRunning;

  const {
    running = true,
    initialElapsed = 0,
    initialPenalties = 0,
  } = options;

  const [elapsedSeconds, setElapsedSeconds] = useState(initialElapsed);
  const [penaltySeconds, setPenaltySeconds] = useState(initialPenalties);
  const [recentPenalty, setRecentPenalty] = useState<number | null>(null);
  const [penaltyCount, setPenaltyCount] = useState(0);

  const penaltyTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // State is a snapshot until the next render, so a penalty added in the same event as
  // completion would be missed. These refs track the same totals synchronously.
  const elapsedRef = useRef(initialElapsed);
  const penaltyRef = useRef(initialPenalties);

  // Time is measured with Date.now() rather than by counting ticks, so pausing never drops
  // a partial second (#26 review). bankedMsRef keeps the leftover milliseconds across pauses,
  // and segmentStartRef is when the current visible stretch began, or null while paused.
  const bankedMsRef = useRef(0);
  const segmentStartRef = useRef<number | null>(null);

  // Clear timeout on unmount
  useEffect(() => {
    return () => {
      if (penaltyTimeoutRef.current) {
        clearTimeout(penaltyTimeoutRef.current);
      }
    };
  }, []);

  // Interval and Visibility API handling
  useEffect(() => {
    if (!running) return;

    let interval: ReturnType<typeof setInterval> | undefined;

    // Moves whole seconds since the last flush into elapsed time and banks the remainder.
    const flush = () => {
      if (segmentStartRef.current === null) return;
      const now = Date.now();
      const total = bankedMsRef.current + (now - segmentStartRef.current);
      const whole = Math.floor(total / 1000);
      if (whole > 0) {
        elapsedRef.current += whole;
        setElapsedSeconds(elapsedRef.current);
      }
      bankedMsRef.current = total - whole * 1000;
      segmentStartRef.current = now;
    };

    const start = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      if (!interval) {
        segmentStartRef.current = Date.now();
        interval = setInterval(flush, 250);
      }
    };

    const stop = () => {
      if (interval) {
        flush();
        clearInterval(interval);
        interval = undefined;
        segmentStartRef.current = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        stop();
      } else {
        start();
      }
    };

    start();

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      stop();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [running]);

  const addPenalty = useCallback((seconds: number) => {
    penaltyRef.current += seconds;
    setPenaltySeconds(penaltyRef.current);
    setRecentPenalty(seconds);
    setPenaltyCount((prev) => prev + 1);

    if (penaltyTimeoutRef.current) {
      clearTimeout(penaltyTimeoutRef.current);
    }

    penaltyTimeoutRef.current = setTimeout(() => {
      setRecentPenalty(null);
    }, 1500);
  }, []);

  // Includes whole seconds not flushed yet, so a score frozen at completion matches the
  // clock after the stop flushes them.
  const getTotalSeconds = useCallback(() => {
    const start = segmentStartRef.current;
    const unflushed = start === null ? 0 : Math.floor((bankedMsRef.current + Date.now() - start) / 1000);
    return elapsedRef.current + unflushed + penaltyRef.current;
  }, []);

  const displayedSeconds = elapsedSeconds + penaltySeconds;

  return {
    elapsedSeconds,
    penaltySeconds,
    displayedSeconds,
    secondsElapsed: displayedSeconds,
    recentPenalty,
    penaltyCount,
    addPenalty,
    getTotalSeconds,
  };
}
