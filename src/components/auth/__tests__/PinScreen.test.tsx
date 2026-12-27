import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PinScreen } from '@/components/auth/PinScreen';

const mockUseAuth = jest.fn();

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

function setupAuth(overrides: Partial<{
  unlock: jest.Mock;
  setPin: jest.Mock;
  hasLock: boolean;
  signOut: jest.Mock;
}> = {}) {
  const auth = {
    unlock: jest.fn().mockResolvedValue(true),
    setPin: jest.fn().mockResolvedValue(undefined),
    hasLock: true,
    signOut: jest.fn(),
    ...overrides,
  };
  mockUseAuth.mockReturnValue(auth);
  return auth;
}

describe('PinScreen', () => {
  afterEach(() => {
    cleanup();
    jest.clearAllMocks();
  });

  test('announces digit count in sr-only live status and ignores Ctrl/Meta/Alt shortcuts', () => {
    setupAuth();
    render(<PinScreen />);
    expect(screen.getByRole('main').id).toBe('main-content');

    const status = screen.getByRole('status');
    expect(status.className).toContain('sr-only');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toBe('0 of 6 digits entered');

    fireEvent.keyDown(window, { key: '1' });
    fireEvent.keyDown(window, { key: '2' });
    expect(status.textContent).toBe('2 of 6 digits entered');

    fireEvent.keyDown(window, { key: '3', ctrlKey: true });
    fireEvent.keyDown(window, { key: '4', metaKey: true });
    fireEvent.keyDown(window, { key: '5', altKey: true });
    expect(status.textContent).toBe('2 of 6 digits entered');

    fireEvent.keyDown(window, { key: 'Backspace' });
    expect(status.textContent).toBe('1 of 6 digits entered');

    const keypadOne = screen.getByRole('button', { name: '1' });
    expect(keypadOne.className).toContain('focus-visible:ring-2');
    expect(keypadOne.className).toContain('focus-visible:ring-[var(--accent-ring)]');
    expect(keypadOne.className).toContain('h-14');
    expect(screen.getByRole('button', { name: 'Backspace' }).className).toContain(
      'focus-visible:ring-2',
    );
    expect(screen.getByRole('button', { name: 'Sign out instead' }).className).toContain(
      'focus-visible:ring-2',
    );

    fireEvent.click(screen.getByRole('button', { name: '9' }));
    expect(status.textContent).toBe('2 of 6 digits entered');
  });

  test('submits the entered PIN to unlock and surfaces an incorrect PIN error', async () => {
    const { unlock } = setupAuth({ unlock: jest.fn().mockResolvedValue(false) });
    render(<PinScreen />);

    for (const digit of ['1', '2', '3', '4', '5', '6']) {
      fireEvent.keyDown(window, { key: digit });
    }

    await waitFor(() => expect(unlock).toHaveBeenCalledWith('123456'));
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Incorrect PIN. Try again.',
    );
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe('0 of 6 digits entered'),
    );
  });

  test('preserves setup then confirmation flow with the keypad', async () => {
    const { setPin, hasLock } = setupAuth({ hasLock: false });
    expect(hasLock).toBe(false);
    render(<PinScreen />);

    expect(screen.getByRole('heading', { name: 'Set a PIN' })).toBeTruthy();
    for (const digit of ['1', '2', '3', '4', '5', '6']) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }
    expect(await screen.findByRole('heading', { name: 'Confirm your PIN' })).toBeTruthy();

    for (const digit of ['1', '2', '3', '4', '5', '6']) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }
    await waitFor(() => expect(setPin).toHaveBeenCalledWith('123456'));
  });
});
