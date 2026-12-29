import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Header } from '@/components/layout/Header';

const mockPush = jest.fn();
let mockPathname = '/';
const mockUseAuth = jest.fn();
const mockUseTransactionContext = jest.fn();
const mockOpenQuickAdd = jest.fn();
const mockGetSyncQueueCount = jest.fn();
const mockBackgroundSync = jest.fn();
const mockGetSyncFailureSummary = jest.fn();

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: mockPush }),
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    children,
    href,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => mockUseTransactionContext(),
}));

jest.mock('@/context/QuickAddContext', () => ({
  useQuickAdd: () => ({ openQuickAdd: mockOpenQuickAdd }),
}));

jest.mock('@/lib/idb', () => ({
  getSyncQueueCount: (...args: unknown[]) => mockGetSyncQueueCount(...args),
}));

jest.mock('@/lib/sync', () => ({
  backgroundSync: (...args: unknown[]) => mockBackgroundSync(...args),
  getSyncFailureSummary: (...args: unknown[]) => mockGetSyncFailureSummary(...args),
  retryPausedEntries: jest.fn().mockResolvedValue(undefined),
}));

describe('Header', () => {
  beforeEach(() => {
    mockPush.mockReset();
    mockPathname = '/';
    mockUseAuth.mockReturnValue({
      state: 'authenticated',
      user: { id: 'user-1', email: 'u@example.com' },
      signOut: jest.fn().mockResolvedValue(undefined),
    });
    mockUseTransactionContext.mockReturnValue({
      hideAmounts: false,
      toggleHideAmounts: jest.fn(),
    });
    mockOpenQuickAdd.mockReset();
    mockGetSyncQueueCount.mockReset().mockResolvedValue(0);
    mockBackgroundSync.mockReset().mockResolvedValue(undefined);
    mockGetSyncFailureSummary.mockReset().mockResolvedValue({
      paused: 0,
      blocked: 0,
      manual: 0,
      ownership: 0,
      upgrade: 0,
    });
  });

  afterEach(() => {
    cleanup();
    jest.clearAllMocks();
  });

  test('shows a 44px-touch header with nav active state and opens Quick Add', () => {
    mockPathname = '/settings';
    render(<Header />);

    const settings = screen.getByRole('link', { name: 'Settings' });
    expect(settings.getAttribute('aria-current')).toBe('page');
    expect(settings.className).toContain('h-11 w-11');

    const hideAmounts = screen.getByRole('button', { name: 'Toggle hide amounts' });
    expect(hideAmounts.className).toContain('h-11 w-11');
    const signOut = screen.getByRole('button', { name: 'Sign out' });
    expect(signOut.className).toContain('h-11 min-w-11');

    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(mockOpenQuickAdd).toHaveBeenCalledTimes(1);
  });

  test('signs out directly when there are no pending changes', async () => {
    const signOut = jest.fn().mockResolvedValue(undefined);
    mockUseAuth.mockReturnValue({
      state: 'authenticated',
      user: { id: 'user-1', email: 'u@example.com' },
      signOut,
    });
    render(<Header />);

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(mockPush).toHaveBeenCalledWith('/login');
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  test('uses ConfirmDialog for sign out with unsaved changes and supports Cancel', async () => {
    const signOut = jest.fn().mockResolvedValue(undefined);
    mockUseAuth.mockReturnValue({
      state: 'authenticated',
      user: { id: 'user-1', email: 'u@example.com' },
      signOut,
    });
    mockGetSyncQueueCount.mockResolvedValue(3);
    render(<Header />);

    const signOutButton = screen.getByRole('button', { name: 'Sign out' });
    fireEvent.click(signOutButton);

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Sign out with unsaved changes?');
    expect(dialog.textContent).toContain('3 changes not synced yet');
    expect(dialog.textContent).toContain('stay saved on this device');
    expect(dialog.textContent).not.toContain('Signing out will lose');
    expect(document.activeElement).toBe(screen.getByTestId('confirm-dialog-cancel'));
    expect(screen.getByTestId('confirm-dialog-confirm').textContent).toBe('Sign Out Anyway');

    fireEvent.click(screen.getByTestId('confirm-dialog-cancel'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(signOut).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();

    fireEvent.click(signOutButton);
    await screen.findByRole('alertdialog');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/login'));
  });

  test('renders the sync issue pill as an accessible Cloud Sync link with live region', async () => {
    mockGetSyncFailureSummary.mockResolvedValue({
      paused: 0,
      blocked: 2,
      manual: 0,
      ownership: 0,
      upgrade: 0,
    });
    await act(async () => {
      render(<Header />);
      await Promise.resolve();
      await Promise.resolve();
    });

    const pill = await screen.findByRole('link', {
      name: '2 sync issues need attention — open Cloud Sync',
    });
    expect(pill.getAttribute('href')).toBe('/settings?section=preferences#cloud-sync');
    expect(pill.textContent).toContain('2');
    expect(pill.textContent).toContain('sync issues');
    expect(screen.queryByRole('button', { name: /stuck/i })).toBeNull();

    const liveRegion = document.querySelector(
      'header [role="status"][aria-live="polite"][aria-atomic="true"]',
    );
    expect(liveRegion).not.toBeNull();
    expect(liveRegion?.className).toContain('sr-only');
    await waitFor(() => expect(mockGetSyncFailureSummary).toHaveBeenCalled());

    const headerSvgs = Array.from(document.querySelectorAll('header svg'));
    expect(headerSvgs.length).toBeGreaterThan(0);
    for (const svg of headerSvgs) {
      expect(svg.getAttribute('aria-hidden')).toBe('true');
    }
  });

  test('announces manual sync results and skips while offline', async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, 'onLine');
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    try {
      render(<Header />);
      fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
      await waitFor(() => expect(mockBackgroundSync).toHaveBeenCalledTimes(1));
      const liveRegion = document.querySelector('header [role="status"]');
      await waitFor(() => expect(liveRegion?.textContent).toBe('Sync complete'));

      Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
      fireEvent(window, new Event('offline'));
      await waitFor(() => expect(screen.getByLabelText('Offline')).toBeTruthy());
      mockBackgroundSync.mockClear();
      fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
      await waitFor(() => expect(liveRegion?.textContent).toBe('Offline — sync skipped'));
      expect(mockBackgroundSync).not.toHaveBeenCalled();
    } finally {
      if (original) {
        Object.defineProperty(navigator, 'onLine', original);
      } else {
        delete (navigator as unknown as { onLine?: boolean }).onLine;
      }
    }
  });

  test('uses singular grammar for one sync issue and marks the offline icon with a strike', async () => {
    mockGetSyncFailureSummary.mockResolvedValue({
      paused: 0,
      blocked: 1,
      manual: 0,
      ownership: 0,
      upgrade: 0,
    });
    await act(async () => {
      render(<Header />);
      await Promise.resolve();
      await Promise.resolve();
    });
    await screen.findByRole('link', {
      name: '1 sync issue needs attention — open Cloud Sync',
    });
  });

  test('renders a distinct struck-through Offline pill icon', async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, 'onLine');
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    try {
      await act(async () => {
        render(<Header />);
        await Promise.resolve();
        await Promise.resolve();
      });
      fireEvent(window, new Event('offline'));
      const offline = await screen.findByLabelText('Offline');
      expect(offline.querySelector('path[d="M4 4l16 16"]')).not.toBeNull();
    } finally {
      if (original) Object.defineProperty(navigator, 'onLine', original);
      else delete (navigator as unknown as { onLine?: boolean }).onLine;
    }
  });
});
