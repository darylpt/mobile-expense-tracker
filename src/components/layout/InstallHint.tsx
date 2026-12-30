'use client';

// ============================================================
// InstallHint — Dismissible, device-local Add-to-Home-Screen hint (DD-125)
//
// Shown only when:
//   - not already running standalone (installed),
//   - not dismissed on this device (localStorage try/catch),
//   - the app has local transaction data (not empty first-run setup),
//   - a captured `beforeinstallprompt` is available (Chromium) OR
//     iOS/Safari-like browser menu guidance applies.
// Never requests push notification permissions and performs no network work.
// ============================================================

import React, { useCallback, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useTransactionContext } from '@/context/TransactionContext';
import {
  clearDeferredInstallPrompt,
  dismissInstallHint,
  ensureInstallPromptListeners,
  getDeferredInstallPrompt,
  isInstallHintDismissed,
  isIosOrSafariLike,
  isStandaloneDisplay,
  subscribeInstallPrompt,
  type BeforeInstallPromptEvent,
} from '@/lib/install-prompt';

export function InstallHint(): React.JSX.Element | null {
  const pathname = usePathname() ?? '/';
  const { transactions, isScopeVerified } = useTransactionContext();

  const [mounted, setMounted] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [standalone, setStandalone] = useState(false);
  const [fallbackEligible, setFallbackEligible] = useState(false);
  const [promptEvent, setPromptEvent] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [promptHandled, setPromptHandled] = useState(false);
  const [installing, setInstalling] = useState(false);

  /* eslint-disable react-hooks/set-state-in-effect -- browser-only install prompt/display-mode/localStorage APIs are read after mount for SSR parity */
  useEffect(() => {
    ensureInstallPromptListeners();
    setPromptEvent(getDeferredInstallPrompt());
    const unsubscribe = subscribeInstallPrompt(() => {
      setPromptEvent(getDeferredInstallPrompt());
    });
    setMounted(true);
    setDismissed(isInstallHintDismissed());
    setStandalone(isStandaloneDisplay());
    setFallbackEligible(isIosOrSafariLike());

    let media: MediaQueryList | null = null;
    const onDisplayModeChange = () => setStandalone(isStandaloneDisplay());
    try {
      if (typeof window.matchMedia === 'function') {
        media = window.matchMedia('(display-mode: standalone)');
        if (typeof media.addEventListener === 'function') {
          media.addEventListener('change', onDisplayModeChange);
        } else if (typeof media.addListener === 'function') {
          media.addListener(onDisplayModeChange);
        }
      }
    } catch {
      // matchMedia unavailable — standalone check still ran above.
    }

    return () => {
      unsubscribe();
      try {
        if (media && typeof media.removeEventListener === 'function') {
          media.removeEventListener('change', onDisplayModeChange);
        } else if (media && typeof media.removeListener === 'function') {
          media.removeListener(onDisplayModeChange);
        }
      } catch {
        // Ignore listener cleanup failures.
      }
    };
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */

  const handleDismiss = useCallback(() => {
    dismissInstallHint();
    setDismissed(true);
  }, []);

  const handleInstall = useCallback(async () => {
    if (!promptEvent || installing) return;
    setInstalling(true);
    try {
      await promptEvent.prompt();
      await promptEvent.userChoice;
    } catch {
      // Prompt may be unavailable/already used; hide prompt-specific affordance.
    } finally {
      clearDeferredInstallPrompt();
      setPromptHandled(true);
      setPromptEvent(null);
      setInstalling(false);
    }
  }, [promptEvent, installing]);

  const isLoginRoute = pathname === '/login' || pathname === '/login/';
  const hasData = isScopeVerified && transactions.length > 0;
  const promptAvailable = promptEvent !== null && !promptHandled;
  const showFallback = !promptAvailable && fallbackEligible && !promptHandled;
  const visible =
    mounted &&
    !dismissed &&
    !standalone &&
    !isLoginRoute &&
    hasData &&
    (promptAvailable || showFallback);

  if (!visible) return null;

  return (
    <div
      data-testid="install-hint"
      className="pointer-events-none fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-4 right-4 z-[25] max-w-full md:bottom-6 md:left-auto md:right-6 md:w-[min(24rem,calc(100vw-3rem))]"
    >
      <div
        role="region"
        aria-label="Install app"
        className="pointer-events-auto mx-auto flex max-w-md flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3.5 py-2.5 text-sm text-[var(--ink-secondary)] shadow-lg md:mx-0 md:max-w-none"
      >
        <div className="min-w-0">
          <p className="break-words font-semibold text-[var(--ink-primary)]">
            Install Expense Tracker for faster access
          </p>
          {showFallback && (
            <p className="mt-0.5 break-words text-xs text-[var(--ink-muted)]">
              Use your browser menu → Add to Home Screen
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {promptAvailable && (
            <button
              type="button"
              onClick={handleInstall}
              disabled={installing}
              className="inline-flex min-h-11 items-center justify-center rounded-md bg-[var(--accent-primary)] px-3 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-card)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] disabled:opacity-100 lg:min-h-9"
            >
              {installing ? 'Installing…' : 'Install'}
            </button>
          )}
          <button
            type="button"
            onClick={handleDismiss}
            className="inline-flex min-h-11 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
          >
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}
