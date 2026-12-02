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
  penaltyCount: number;
  addPenalty: (seconds: number) => void;
  /** Elapsed plus penalty seconds, current even before React re-renders or the next flush. */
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
      }
      segmentStartRef.current = null;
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

  const getTotalSeconds = useCallback(() => {
    const unflushedWhole = segmentStartRef.current !== null
      ? Math.floor((bankedMsRef.current + (Date.now() - segmentStartRef.current)) / 1000)
      : 0;
    return elapsedRef.current + unflushedWhole + penaltyRef.current;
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
