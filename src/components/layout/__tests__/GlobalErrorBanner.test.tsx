import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { GlobalErrorBanner } from '@/components/layout/GlobalErrorBanner';

let mockError: string | null = null;
let mockAuth = {
  state: 'authenticated' as 'authenticated' | 'disabled' | 'loading' | 'unauthenticated',
  user: { id: 'user-1' } as { id: string } | null,
};
let mockOverview = {
  paused: 0,
  blocked: 0,
  manual: 0,
  ownership: 0,
  upgrade: 0,
  pending: 0,
  recoverableDeletionsCount: 0,
  datasetMarkerStatus: null as string | null,
  datasetMarkerError: null as string | null,
  lastSyncTime: null as number | null,
};

jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => ({ error: mockError }),
}));

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => mockAuth,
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

jest.mock('@/lib/sync', () => ({
  getSyncStatusOverview: jest.fn(async () => mockOverview),
}));

beforeEach(() => {
  mockError = null;
  mockAuth = { state: 'authenticated', user: { id: 'user-1' } };
  mockOverview = {
    paused: 0,
    blocked: 0,
    manual: 0,
    ownership: 0,
    upgrade: 0,
    pending: 0,
    recoverableDeletionsCount: 0,
    datasetMarkerStatus: 'applied',
    datasetMarkerError: null,
    lastSyncTime: null,
  };
});

afterEach(() => {
  cleanup();
});

test('renders scope errors with max-w-6xl, touch-sized dismiss, focus ring, and hidden icons', () => {
  mockError = 'Local data is locked to another account.';
  render(<GlobalErrorBanner />);
  const banner = screen.getByRole('alert');
  expect(banner.textContent).toContain('Local data is locked to another account.');
  const wrapper = banner.parentElement as HTMLElement;
  expect(wrapper.className).toContain('max-w-6xl');
  expect(wrapper.className).toContain('px-4');
  const dismiss = screen.getByRole('button', { name: 'Dismiss error' });
  expect(dismiss.getAttribute('type')).toBe('button');
  expect(dismiss.className).toContain('h-11 w-11');
  expect(dismiss.className).toContain('lg:h-9 lg:w-9');
  expect(dismiss.className).toContain('focus-visible:ring-2');
  expect(dismiss.className).toContain('focus-visible:ring-[var(--accent-ring)]');
  for (const svg of Array.from(banner.querySelectorAll('svg'))) {
    expect(svg.getAttribute('aria-hidden')).toBe('true');
  }
  fireEvent.click(dismiss);
  expect(screen.queryByRole('alert')).toBeNull();
});

test('renders a dataset conflict global alert linking to the replacement anchor', async () => {
  mockOverview = {
    ...mockOverview,
    datasetMarkerStatus: 'conflict',
    datasetMarkerError: 'Local edits waiting.',
  };
  await act(async () => {
    render(<GlobalErrorBanner />);
    await Promise.resolve();
    await Promise.resolve();
  });
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('Another device replaced your cloud data with a newer import.');
  const link = screen.getByRole('link', { name: 'Review import conflict' });
  expect(link.getAttribute('href')).toBe('/settings?section=data#cloud-replacement');
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss sync alert' }));
  expect(screen.queryByRole('alert')).toBeNull();
});

test('renders an upgrade-required global alert without masking an existing context error', async () => {
  mockOverview = { ...mockOverview, upgrade: 1 };
  mockError = 'Scope error wins';
  const { unmount } = render(<GlobalErrorBanner />);
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Scope error wins'));
  unmount();

  mockError = null;
  await act(async () => {
    render(<GlobalErrorBanner />);
    await Promise.resolve();
    await Promise.resolve();
  });
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('refresh or update the app before syncing again');
  expect(screen.getByRole('link', { name: 'Open Cloud Sync' }).getAttribute('href'))
    .toBe('/settings?section=preferences#cloud-sync');
});

test('stays silent for synced and local-only states', async () => {
  mockAuth = { state: 'disabled', user: null };
  let container: HTMLElement;
  await act(async () => {
    ({ container } = render(<GlobalErrorBanner />));
    await Promise.resolve();
  });
  expect(container!.firstChild).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('scopes the dismissed alert key to the user id so another account sees its alert', async () => {
  mockOverview = {
    ...mockOverview,
    datasetMarkerStatus: 'conflict',
    datasetMarkerError: 'Another device replaced your cloud data with a newer import.',
  };
  const { rerender } = render(<GlobalErrorBanner />);
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss sync alert' }));
  expect(screen.queryByRole('alert')).toBeNull();

  mockAuth = { state: 'authenticated', user: { id: 'user-2' } };
  await act(async () => {
    rerender(<GlobalErrorBanner />);
    await Promise.resolve();
    await Promise.resolve();
  });
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('Another device replaced your cloud data with a newer import.');
});
