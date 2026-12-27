import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    expect(dialog.textContent).toContain('3 unsaved changes');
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
});
