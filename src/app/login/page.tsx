// ============================================================
// Login page — Google OAuth + magic link sign-in
//
// No nav/header, centered card, full viewport height.
// Google is the primary action; email magic link is fallback.
// Handles: idle, sending, success (with resend cooldown), error.
// If auth is disabled (no Supabase env vars) shows a message.
// ============================================================

'use client';

import { useState, useEffect, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Button } from '@/components/common/Button';
import { Input } from '@/components/common/Input';
import { useAuth } from '@/context/AuthContext';

function BrandHeader({ subtitle }: { subtitle?: string }) {
  return (
    <div className="mb-6 text-center">
      <div
        className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-primary)] text-white shadow-sm"
        aria-hidden="true"
      >
        <svg
          className="h-6 w-6"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A1.5 1.5 0 0 1 19 5.5V8M4 6.5V18a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1H6.5A2.5 2.5 0 0 1 4 7.5M16.5 14.5h.01"
          />
        </svg>
      </div>
      <h1 className="text-xl font-semibold text-[var(--ink-primary)]">
        Expense Tracker
      </h1>
      {subtitle && (
        <p className="mt-1 text-sm text-[var(--ink-secondary)]">{subtitle}</p>
      )}
    </div>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const { state, signIn, signInWithOAuth } = useAuth();
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<
    'idle' | 'sending' | 'sent' | 'error'
  >('idle');
  // SSR-safe: initialize from URL so the effect only needs to clean the URL
  const [error, setError] = useState(() => {
    if (typeof window === 'undefined') return '';
    const params = new URLSearchParams(window.location.search);
    return params.get('error_description') || params.get('error') || '';
  });
  const [cooldown, setCooldown] = useState(0);
  const [oauthLoading, setOauthLoading] = useState(false);

  // Redirect if already authenticated
  useEffect(() => {
    if (state === 'authenticated') router.push('/');
  }, [state, router]);

  // Clean OAuth callback error params from the URL after initial render
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('error')) {
      window.history.replaceState({}, '', '/login');
    }
  }, []);

  // 30-second cooldown before resend is allowed
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) return;

    setStatus('sending');
    setError('');

    const result = await signIn(trimmed);

    if (result.error) {
      setError(result.error);
      setStatus('error');
    } else {
      setStatus('sent');
      setCooldown(30);
    }
  };

  const handleGoogleSignIn = async () => {
    setOauthLoading(true);
    setError('');

    const result = await signInWithOAuth();

    if (result.error) {
      setError(result.error);
      setOauthLoading(false);
    }
    // On success, Supabase redirects the browser — no further handling needed
  };

  // Loading or authenticated — show spinner (AuthGuard also handles this)
  if (state === 'loading' || state === 'authenticated') {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="flex flex-1 items-center justify-center bg-[var(--surface-canvas)]"
      >
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-[var(--border-hairline)] border-t-[var(--accent-primary)]" />
      </main>
    );
  }

  // Supabase not configured — show message with link to dashboard
  if (state === 'disabled') {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="flex flex-1 items-center justify-center bg-[var(--surface-canvas)] p-4"
      >
        <div className="w-full max-w-sm rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-6 text-center shadow-sm sm:p-8">
          <BrandHeader />
          <p className="text-sm text-[var(--ink-secondary)]">
            No authentication configured.
          </p>
          <Link
            href="/"
            className="mt-4 inline-flex min-h-11 items-center justify-center rounded text-sm font-medium text-[var(--accent-text)] transition-colors hover:text-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
          >
            Go to Dashboard &rarr;
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="flex flex-1 items-center justify-center bg-[var(--surface-canvas)] p-4"
    >
      <div className="w-full max-w-sm rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-6 shadow-sm sm:p-8">
        <BrandHeader subtitle="Sign in to sync your local ledger across devices." />

        {/* Google OAuth — primary action */}
        <Button
          type="button"
          variant="primary"
          className="w-full"
          onClick={handleGoogleSignIn}
          disabled={oauthLoading}
          isLoading={oauthLoading}
        >
          <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
              fill="#4285F4"
            />
            <path
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              fill="#34A853"
            />
            <path
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              fill="#FBBC05"
            />
            <path
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              fill="#EA4335"
            />
          </svg>
          Continue with Google
        </Button>

        {/* Divider */}
        <div className="my-6 flex items-center gap-3">
          <div className="h-px flex-1 bg-[var(--border-hairline)]" />
          <span className="text-xs text-[var(--ink-muted)]">
            or
          </span>
          <div className="h-px flex-1 bg-[var(--border-hairline)]" />
        </div>

        {/* Magic link — fallback */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            type="email"
            label="Email address"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={status === 'sending'}
            autoComplete="email"
            aria-describedby={error ? 'login-error' : undefined}
          />

          {status === 'sent' ? (
            <div>
              <p
                role="status"
                aria-live="polite"
                className="mb-3 text-sm text-[var(--semantic-positive)]"
              >
                Check your email for the magic link.
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={cooldown > 0}
                onClick={() => handleSubmit()}
              >
                {cooldown > 0
                  ? `Send again (${cooldown}s)`
                  : 'Send again'}
              </Button>
            </div>
          ) : (
            <Button
              type="submit"
              variant="secondary"
              className="w-full"
              isLoading={status === 'sending'}
            >
              {status === 'sending'
                ? 'Sending…'
                : 'Send magic link'}
            </Button>
          )}
        </form>

        {error && (
          <p
            id="login-error"
            role="alert"
            className="mt-4 text-sm text-[var(--semantic-danger)]"
          >
            {error}
          </p>
        )}
      </div>
    </main>
  );
}
