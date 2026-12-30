// ============================================================
// useMonthRollover — Month-boundary awareness on visibility/focus
//
// If the app stays mounted across a calendar month boundary while
// the user is still viewing the month that was current, advance to
// the new current month when the page becomes visible or focused.
// Deliberate past/future browsing is never overridden. No polling.
// ============================================================

'use client';

import { useEffect, useRef } from 'react';
import type { MonthYear } from '@/types';
import { getCurrentMonthYear } from '@/lib/utils';

export function isSameMonthYear(a: MonthYear, b: MonthYear): boolean {
  return a.year === b.year && a.month === b.month;
}

export function useMonthRollover(
  monthYear: MonthYear,
  setMonthYear: (monthYear: MonthYear) => void,
  options?: { enabled?: boolean },
): void {
  const enabled = options?.enabled ?? true;
  const selectedRef = useRef(monthYear);
  const setterRef = useRef(setMonthYear);
  const enabledRef = useRef(enabled);

  useEffect(() => {
    selectedRef.current = monthYear;
    setterRef.current = setMonthYear;
    enabledRef.current = enabled;
  });

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    let lastObservedNow = getCurrentMonthYear();

    const checkRollover = () => {
      if (!enabledRef.current) return;
      const now = getCurrentMonthYear();
      const previousNow = lastObservedNow;
      lastObservedNow = now;
      if (isSameMonthYear(now, previousNow)) return;
      if (isSameMonthYear(selectedRef.current, previousNow)) {
        setterRef.current(now);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkRollover();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', checkRollover);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', checkRollover);
    };
  }, [enabled]);
}
