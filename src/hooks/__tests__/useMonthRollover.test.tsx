import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { useMonthRollover } from '@/hooks/useMonthRollover';
import type { MonthYear } from '@/types';

function Harness({
  initial,
  onSet,
}: {
  initial: MonthYear;
  onSet: (m: MonthYear) => void;
}) {
  const [monthYear, setMonthYear] = React.useState(initial);
  useMonthRollover(monthYear, (next) => {
    onSet(next);
    setMonthYear(next);
  });
  return (
    <span data-testid="month">
      {monthYear.year}-{monthYear.month + 1}
    </span>
  );
}

afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

test('advances when viewing the old current month across a boundary on focus', () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 31, 12, 0, 0));
  const onSet = jest.fn();
  render(<Harness initial={{ year: 2026, month: 11 }} onSet={onSet} />);
  expect(screen.getByTestId('month').textContent).toBe('2026-12');

  act(() => {
    jest.setSystemTime(new Date(2027, 0, 1, 9, 0, 0));
    window.dispatchEvent(new Event('focus'));
  });
  expect(onSet).toHaveBeenCalledWith({ year: 2027, month: 0 });
  expect(screen.getByTestId('month').textContent).toBe('2027-1');
});

test('advances on visible visibilitychange and never overrides deliberate past/future browsing', () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 31, 12, 0, 0));
  const pastSet = jest.fn();
  const { unmount } = render(
    <Harness initial={{ year: 2026, month: 9 }} onSet={pastSet} />,
  );
  act(() => {
    jest.setSystemTime(new Date(2027, 0, 1, 9, 0, 0));
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(pastSet).not.toHaveBeenCalled();
  unmount();

  jest.setSystemTime(new Date(2027, 0, 1, 9, 0, 0));
  const currentSet = jest.fn();
  render(<Harness initial={{ year: 2027, month: 0 }} onSet={currentSet} />);
  act(() => {
    jest.setSystemTime(new Date(2027, 0, 31, 23, 0, 0));
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(currentSet).not.toHaveBeenCalled();
  act(() => {
    jest.setSystemTime(new Date(2027, 1, 1, 8, 0, 0));
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(currentSet).toHaveBeenCalledWith({ year: 2027, month: 1 });
});

test('does not advance a future month when the calendar rolls over', () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 31, 12, 0, 0));
  const onSet = jest.fn();
  render(<Harness initial={{ year: 2027, month: 0 }} onSet={onSet} />);
  act(() => {
    jest.setSystemTime(new Date(2027, 0, 1, 9, 0, 0));
    window.dispatchEvent(new Event('focus'));
  });
  expect(onSet).not.toHaveBeenCalled();
});
