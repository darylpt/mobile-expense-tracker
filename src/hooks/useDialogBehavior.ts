'use client';

// ============================================================
// useDialogBehavior — Shared accessible dialog behavior
//
// - Ref-counted body scroll lock that is safe for nested dialogs
// - Module-level dialog stack so only the topmost open dialog
//   handles Escape and Tab focus wrapping
// - Moves focus inside on open and restores it to the trigger
//   on close/unmount when no other dialog owns focus
// ============================================================

import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

export interface UseDialogBehaviorOptions {
  isOpen: boolean;
  onClose: () => void;
  canClose?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface DialogStackEntry {
  getContainer: () => HTMLElement | null;
}

const dialogStack: DialogStackEntry[] = [];
let openDialogCount = 0;
let savedBodyOverflow: string | null = null;

function lockBodyScroll(): void {
  if (typeof document === 'undefined' || !document.body) return;
  if (openDialogCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
  }
  openDialogCount += 1;
  document.body.style.overflow = 'hidden';
}

function unlockBodyScroll(): void {
  if (typeof document === 'undefined' || !document.body) return;
  if (openDialogCount <= 0) return;
  openDialogCount -= 1;
  if (openDialogCount === 0) {
    document.body.style.overflow = savedBodyOverflow ?? '';
    savedBodyOverflow = null;
  }
}

function isElementVisibleAndEnabled(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.hasAttribute('hidden')) return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;
  if (el.getAttribute('aria-disabled') === 'true') return false;
  if (el.hasAttribute('disabled')) return false;
  if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  if (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'hidden') {
    return false;
  }
  if (
    typeof (el as HTMLButtonElement).disabled === 'boolean' &&
    (el as HTMLButtonElement).disabled
  ) {
    return false;
  }
  if (typeof el.matches === 'function') {
    try {
      if (el.matches(':disabled')) return false;
    } catch {
      // Ignore selector support issues in older environments.
    }
  }
  const view = el.ownerDocument?.defaultView;
  const computed = view?.getComputedStyle ? view.getComputedStyle(el) : null;
  if (computed) {
    if (
      computed.display === 'none' ||
      computed.visibility === 'hidden' ||
      computed.visibility === 'collapse' ||
      computed.opacity === '0'
    ) {
      return false;
    }
  }
  let node: HTMLElement | null = el;
  while (node) {
    if (
      node.style &&
      (node.style.display === 'none' || node.style.visibility === 'hidden')
    ) {
      return false;
    }
    node = node.parentElement;
  }
  return true;
}

function isTabbable(el: HTMLElement): boolean {
  if (!isElementVisibleAndEnabled(el)) return false;
  if (el.hasAttribute('tabindex')) {
    const rawIndex = Number(el.getAttribute('tabindex'));
    if (!Number.isFinite(rawIndex) || rawIndex < 0) return false;
  }
  return true;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  ).filter(isTabbable);
}

function isTopmostEntry(entry: DialogStackEntry): boolean {
  const myContainer = entry.getContainer();
  const myIndex = dialogStack.indexOf(entry);
  if (myIndex === -1) return false;

  for (let index = 0; index < dialogStack.length; index += 1) {
    const other = dialogStack[index];
    if (other === entry) continue;
    const otherContainer = other.getContainer();
    if (myContainer && otherContainer && myContainer !== otherContainer) {
      if (myContainer.contains(otherContainer)) {
        // Another open dialog is nested inside this one, so it is above.
        return false;
      }
      if (otherContainer.contains(myContainer)) {
        // This dialog is nested inside the other one, so it is above it.
        continue;
      }
    }
    if (index > myIndex) return false;
  }
  return true;
}

function focusElement(el: HTMLElement | null | undefined): boolean {
  if (!el || typeof el.focus !== 'function') return false;
  try {
    el.focus({ preventScroll: true });
  } catch {
    try {
      el.focus();
    } catch {
      return false;
    }
  }
  return typeof document === 'undefined' || document.activeElement === el;
}

export function useDialogBehavior(
  containerRef: RefObject<HTMLElement | null>,
  options: UseDialogBehaviorOptions
): void {
  const { isOpen } = options;
  const optionsRef = useRef(options);

  useEffect(() => {
    optionsRef.current = options;
  });

  useEffect(() => {
    if (!isOpen) return;
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const container = containerRef.current;
    const activeElement = document.activeElement;
    const trigger =
      typeof HTMLElement !== 'undefined' && activeElement instanceof HTMLElement
        ? activeElement
        : null;

    const entry: DialogStackEntry = {
      getContainer: () => containerRef.current,
    };
    dialogStack.push(entry);
    lockBodyScroll();

    let cancelled = false;
    let rafId: number | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const clearScheduledFocus = () => {
      if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
      rafId = null;
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      timeoutId = null;
    };

    const focusInitial = (): boolean => {
      const currentContainer = containerRef.current;
      const preferred = optionsRef.current.initialFocusRef?.current ?? null;
      if (preferred && isElementVisibleAndEnabled(preferred)) {
        if (focusElement(preferred)) return true;
      }
      if (!currentContainer) return false;
      const focusables = getFocusableElements(currentContainer);
      if (focusables.length > 0) {
        focusElement(focusables[0]);
        return true;
      }
      focusElement(currentContainer);
      return true;
    };

    const scheduleFocusRetry = (attempt: number) => {
      if (cancelled || attempt > 3) return;
      const run = () => {
        rafId = null;
        timeoutId = null;
        if (cancelled) return;
        if (!focusInitial()) {
          scheduleFocusRetry(attempt + 1);
        }
      };
      if (typeof window.requestAnimationFrame === 'function') {
        rafId = window.requestAnimationFrame(run);
      } else {
        timeoutId = setTimeout(run, 0);
      }
    };

    if (!focusInitial()) {
      // Portal content may not be mounted yet on the very first effect pass.
      scheduleFocusRetry(0);
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isTopmostEntry(entry)) return;

      if (event.key === 'Escape') {
        if (optionsRef.current.canClose === false) return;
        event.preventDefault();
        optionsRef.current.onClose();
        return;
      }

      if (event.key !== 'Tab') return;

      const currentContainer = containerRef.current;
      if (!currentContainer) {
        event.preventDefault();
        return;
      }

      const focusables = getFocusableElements(currentContainer);
      if (focusables.length === 0) {
        event.preventDefault();
        if (isElementVisibleAndEnabled(currentContainer)) {
          focusElement(currentContainer);
        }
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;

      if (!active || !currentContainer.contains(active)) {
        event.preventDefault();
        focusElement(first);
        return;
      }

      const activeIndex = focusables.indexOf(active);
      if (activeIndex === -1) {
        event.preventDefault();
        focusElement(event.shiftKey ? last : first);
        return;
      }

      if (event.shiftKey) {
        if (activeIndex === 0) {
          event.preventDefault();
          focusElement(last);
        }
      } else if (activeIndex === focusables.length - 1) {
        event.preventDefault();
        focusElement(first);
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      cancelled = true;
      clearScheduledFocus();
      document.removeEventListener('keydown', handleKeyDown);

      const stackIndex = dialogStack.indexOf(entry);
      if (stackIndex !== -1) {
        dialogStack.splice(stackIndex, 1);
      }
      unlockBodyScroll();

      if (trigger && trigger.isConnected) {
        const focusInAnotherDialog = dialogStack.some((stackEntry) => {
          const otherContainer = stackEntry.getContainer();
          if (!otherContainer || otherContainer === container) {
            return false;
          }
          return otherContainer.contains(document.activeElement);
        });
        if (!focusInAnotherDialog) {
          focusElement(trigger);
        }
      }
    };
  }, [isOpen, containerRef]);
}
