// ============================================================
// install-prompt.ts — Device-local PWA install hint helpers (DD-125)
//
// Captures `beforeinstallprompt` as early as the client bundle loads, exposes
// a small subscription for the Add-to-Home-Screen hint, and detects standalone
// display / iOS-Safari-like fallback guidance. Never touches push APIs.
// ============================================================

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
}

export const INSTALL_HINT_DISMISSED_STORAGE_KEY =
  'expense_tracker_install_hint_dismissed_v1';

const listeners = new Set<() => void>();
let initialized = false;
let deferredPrompt: BeforeInstallPromptEvent | null = null;

function notify(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // A subscriber failure must not break prompt capture.
    }
  }
}

/** Attach one-time window listeners. Idempotent and SSR-safe. */
export function ensureInstallPromptListeners(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  window.addEventListener('beforeinstallprompt', (event) => {
    try {
      event.preventDefault();
    } catch {
      // Event may be non-cancelable in synthetic environments.
    }
    deferredPrompt = event as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    notify();
  });
}

// Capture the event as soon as this module is evaluated in the browser,
// even if the hint component mounts after the browser fires it.
ensureInstallPromptListeners();

export function getDeferredInstallPrompt(): BeforeInstallPromptEvent | null {
  return deferredPrompt;
}

export function clearDeferredInstallPrompt(): void {
  deferredPrompt = null;
  notify();
}

export function subscribeInstallPrompt(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Reset captured prompt state for isolated unit tests. */
export function resetInstallPromptForTests(): void {
  deferredPrompt = null;
}

/** True when the PWA is already running installed/standalone. */
export function isStandaloneDisplay(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches
    ) {
      return true;
    }
  } catch {
    // matchMedia unavailable — fall through to navigator.standalone.
  }
  const navigatorWithStandalone = window.navigator as Navigator & {
    standalone?: boolean;
  };
  return navigatorWithStandalone.standalone === true;
}

/**
 * True for iOS/iPadOS and Safari-like browsers where `beforeinstallprompt` is
 * not fired and the browser-menu `Add to Home Screen` guidance applies.
 */
export function isIosOrSafariLike(
  userAgent: string = typeof navigator !== 'undefined' ? navigator.userAgent : '',
): boolean {
  const ua = userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  if (
    typeof navigator !== 'undefined' &&
    /Macintosh/i.test(ua) &&
    (navigator.maxTouchPoints ?? 0) > 1
  ) {
    return true;
  }
  return /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Edg|OPR|Android/i.test(ua);
}

export function isInstallHintDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(INSTALL_HINT_DISMISSED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissInstallHint(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(INSTALL_HINT_DISMISSED_STORAGE_KEY, '1');
  } catch {
    // Storage unavailable (private mode/quota) — dismissal still applies in memory.
  }
}
