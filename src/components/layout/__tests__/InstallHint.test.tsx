import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { InstallHint } from '../InstallHint';
import {
  INSTALL_HINT_DISMISSED_STORAGE_KEY,
  resetInstallPromptForTests,
} from '@/lib/install-prompt';

const mockUseTransactionContext = jest.fn();
let mockPathname = '/';

jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => mockUseTransactionContext(),
}));

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
}));

type PromptEvent = Event & {
  prompt: jest.Mock<Promise<void>, []>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

function createPromptEvent(outcome: 'accepted' | 'dismissed' = 'accepted'): PromptEvent {
  const event = new Event('beforeinstallprompt', { cancelable: true }) as PromptEvent;
  event.prompt = jest.fn().mockResolvedValue(undefined);
  event.userChoice = Promise.resolve({ outcome, platform: 'web' });
  return event;
}

function dispatchPrompt(event: PromptEvent): void {
  act(() => {
    window.dispatchEvent(event);
  });
}

function setUserAgent(userAgent: string): void {
  Object.defineProperty(window.navigator, 'userAgent', {
    configurable: true,
    value: userAgent,
  });
}

beforeEach(() => {
  localStorage.clear();
  resetInstallPromptForTests();
  mockPathname = '/';
  setUserAgent(
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  );
  Object.defineProperty(window.navigator, 'standalone', {
    configurable: true,
    value: undefined,
  });
  mockUseTransactionContext.mockReturnValue({
    transactions: [{ id: 'tx-1' }],
    isScopeVerified: true,
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetInstallPromptForTests();
});

test('renders nothing during SSR and without captured prompt or Safari-like fallback', () => {
  expect(renderToString(<InstallHint />)).toBe('');
  render(<InstallHint />);
  expect(screen.queryByTestId('install-hint')).toBeNull();
});

test('shows Install when beforeinstallprompt is captured, calls prompt(), and hides after choice', async () => {
  const event = createPromptEvent('accepted');
  dispatchPrompt(event);
  render(<InstallHint />);
  expect(screen.getByText('Install Expense Tracker for faster access')).toBeTruthy();
  const hint = screen.getByTestId('install-hint');
  expect(hint.className).toContain('fixed');
  expect(hint.className).toContain('pointer-events-none');
  expect(hint.className).toContain('z-[25]');
  expect(hint.className).toContain('md:bottom-6');
  expect(hint.className).toContain('md:right-6');
  const install = screen.getByRole('button', { name: 'Install' });
  expect(install.className).toContain('min-h-11');
  expect(install.className).toContain('lg:min-h-9');
  expect(screen.getByRole('button', { name: 'Dismiss' }).className).toContain('min-h-11');

  fireEvent.click(install);
  await waitFor(() => expect(event.prompt).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByTestId('install-hint')).toBeNull());
});

test('Dismiss stores device-local preference and persists across remount', () => {
  dispatchPrompt(createPromptEvent());
  const first = render(<InstallHint />);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(localStorage.getItem(INSTALL_HINT_DISMISSED_STORAGE_KEY)).toBe('1');
  expect(screen.queryByTestId('install-hint')).toBeNull();
  first.unmount();

  dispatchPrompt(createPromptEvent());
  render(<InstallHint />);
  expect(screen.queryByTestId('install-hint')).toBeNull();
});

test('suppresses when standalone or without local transaction data or on login', () => {
  const event = createPromptEvent();
  dispatchPrompt(event);
  mockUseTransactionContext.mockReturnValue({ transactions: [], isScopeVerified: true });
  const { rerender } = render(<InstallHint />);
  expect(screen.queryByTestId('install-hint')).toBeNull();

  mockUseTransactionContext.mockReturnValue({
    transactions: [{ id: 'tx-1' }],
    isScopeVerified: false,
  });
  rerender(<InstallHint />);
  expect(screen.queryByTestId('install-hint')).toBeNull();

  mockUseTransactionContext.mockReturnValue({
    transactions: [{ id: 'tx-1' }],
    isScopeVerified: true,
  });
  mockPathname = '/login/';
  rerender(<InstallHint />);
  expect(screen.queryByTestId('install-hint')).toBeNull();

  mockPathname = '/';
  const originalMatchMedia = window.matchMedia;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: query === '(display-mode: standalone)',
      media: query,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
      dispatchEvent: jest.fn(),
      onchange: null,
    }),
  });
  try {
    rerender(<InstallHint key="standalone" />);
    expect(screen.queryByTestId('install-hint')).toBeNull();
  } finally {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: originalMatchMedia,
    });
  }
});

test('shows browser-menu fallback guidance on iOS/Safari without a prompt event', () => {
  setUserAgent(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  );
  render(<InstallHint />);
  expect(screen.getByTestId('install-hint')).toBeTruthy();
  expect(
    screen.getByText('Use your browser menu → Add to Home Screen'),
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Install' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(screen.queryByTestId('install-hint')).toBeNull();
});
