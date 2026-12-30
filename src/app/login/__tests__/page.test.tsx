import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import LoginPage from '@/app/login/page';

const mockPush = jest.fn();
const mockUseAuth = jest.fn();

jest.mock('next/navigation', () => ({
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

describe('LoginPage', () => {
  beforeEach(() => {
    mockPush.mockReset();
    window.history.replaceState(null, '', '/login');
  });

  afterEach(() => {
    cleanup();
    jest.clearAllMocks();
  });

  test('disabled auth shows the Expense Tracker brand h1, main target, and dashboard link', () => {
    mockUseAuth.mockReturnValue({
      state: 'disabled',
      signIn: jest.fn(),
      signInWithOAuth: jest.fn(),
    });
    render(<LoginPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Expense Tracker' })).toBeTruthy();
    expect(screen.getByText('No authentication configured.')).toBeTruthy();
    expect(screen.getByRole('main').id).toBe('main-content');
    const link = screen.getByRole('link', { name: /Go to Dashboard/ });
    expect(link.getAttribute('href')).toBe('/');
    expect(link.className).toContain('min-h-11');
    expect(link.className).toContain('inline-flex');
    expect(link.className).toContain('items-center');
  });

  test('renders brand header, active sync copy, Google primary CTA, and secondary magic-link CTA', () => {
    mockUseAuth.mockReturnValue({
      state: 'unauthenticated',
      signIn: jest.fn(),
      signInWithOAuth: jest.fn(),
    });
    render(<LoginPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Expense Tracker' })).toBeTruthy();
    expect(
      screen.getByText('Sign in to sync your local ledger across devices.'),
    ).toBeTruthy();

    const google = screen.getByRole('button', { name: 'Continue with Google' });
    expect(google.getAttribute('type')).toBe('button');
    expect(google.className).toContain('bg-[var(--accent-primary)]');
    expect(google.className).toContain('focus-visible:ring-2');

    const magicLink = screen.getByRole('button', { name: 'Send magic link' });
    expect(magicLink.getAttribute('type')).toBe('submit');
    expect(magicLink.className).toContain('bg-[var(--surface-subtle)]');
    expect(magicLink.className).not.toContain('bg-[var(--accent-primary)]');

    const email = screen.getByLabelText('Email address') as HTMLInputElement;
    expect(email.getAttribute('type')).toBe('email');
    expect(email.getAttribute('autocomplete')).toBe('email');
  });

  test('shows Sending… while pending and wires the error alert to the email input', async () => {
    let resolveSignIn: (value: { error: string | null }) => void = () => {};
    const signIn = jest.fn(
      () =>
        new Promise<{ error: string | null }>((resolve) => {
          resolveSignIn = resolve;
        }),
    );
    mockUseAuth.mockReturnValue({
      state: 'unauthenticated',
      signIn,
      signInWithOAuth: jest.fn(),
    });
    render(<LoginPage />);

    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'user@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send magic link' }));

    await waitFor(() => {
      const sending = screen.getByRole('button', { name: /Sending…/ }) as HTMLButtonElement;
      expect(sending.disabled).toBe(true);
    });
    expect(signIn).toHaveBeenCalledWith('user@example.com');
    expect((screen.getByLabelText('Email address') as HTMLInputElement).disabled).toBe(true);

    await act(async () => {
      resolveSignIn({ error: 'Invalid email address' });
    });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Invalid email address');
    expect(alert.getAttribute('id')).toBe('login-error');
    expect(screen.getByLabelText('Email address').getAttribute('aria-describedby')).toBe(
      'login-error',
    );
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Send magic link' })).toBeTruthy();
    });
  });
});
