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

  const bankedMsRef = useRef(0);
  const penaltyTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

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
    let segmentStart = 0;

    const flush = () => {
      const now = Date.now();
      const total = bankedMsRef.current + (now - segmentStart);
      const whole = Math.floor(total / 1000);
      if (whole > 0) {
        setElapsedSeconds((prev) => prev + whole);
      }
      bankedMsRef.current = total - whole * 1000;
      segmentStart = now;
    };

    const start = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      if (!interval) {
        segmentStart = Date.now();
        interval = setInterval(flush, 250);
      }
    };

    const stop = () => {
      if (interval) {
        flush();
        clearInterval(interval);
        interval = undefined;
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
    setPenaltySeconds((prev) => prev + seconds);
    setRecentPenalty(seconds);
    setPenaltyCount((prev) => prev + 1);

    if (penaltyTimeoutRef.current) {
      clearTimeout(penaltyTimeoutRef.current);
    }

    penaltyTimeoutRef.current = setTimeout(() => {
      setRecentPenalty(null);
    }, 1500);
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
  };
}
