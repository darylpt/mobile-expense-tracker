import React, { useRef, useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useDialogBehavior } from '@/hooks/useDialogBehavior';

function TestDialog({
  isOpen,
  onClose,
  canClose = true,
  preferred = false,
  label = 'Test dialog',
}: {
  isOpen: boolean;
  onClose: () => void;
  canClose?: boolean;
  preferred?: boolean;
  label?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const preferredRef = useRef<HTMLButtonElement>(null);
  useDialogBehavior(containerRef, {
    isOpen,
    onClose,
    canClose,
    initialFocusRef: preferred ? preferredRef : undefined,
  });

  if (!isOpen) return null;
  return (
    <div ref={containerRef} role="dialog" aria-label={label} tabIndex={-1}>
      <button type="button">First</button>
      <button type="button" disabled>
        Disabled
      </button>
      <button type="button" ref={preferredRef}>
        Middle
      </button>
      <button type="button">Last</button>
    </div>
  );
}

function Harness({
  canClose = true,
  preferred = false,
  onCloseSpy,
}: {
  canClose?: boolean;
  preferred?: boolean;
  onCloseSpy?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Open dialog
      </button>
      <TestDialog
        isOpen={open}
        canClose={canClose}
        preferred={preferred}
        onClose={() => {
          onCloseSpy?.();
          setOpen(false);
        }}
      />
    </div>
  );
}

function NestedHarness() {
  const [outerOpen, setOuterOpen] = useState(false);
  const [innerOpen, setInnerOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOuterOpen(true)}>
        Open outer
      </button>
      <TestDialog
        isOpen={outerOpen}
        label="Outer dialog"
        onClose={() => setOuterOpen(false)}
      />
      {outerOpen && (
        <>
          <button type="button" onClick={() => setInnerOpen(true)}>
            Open inner
          </button>
          <TestDialog
            isOpen={innerOpen}
            label="Inner dialog"
            onClose={() => setInnerOpen(false)}
          />
        </>
      )}
    </div>
  );
}

describe('useDialogBehavior', () => {
  afterEach(() => {
    cleanup();
    document.body.style.overflow = '';
  });

  test('moves initial focus to the first enabled focusable or the preferred ref', () => {
    const { unmount } = render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Open dialog' });
    trigger.focus();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'First' }));
    unmount();

    document.body.style.overflow = '';
    render(<Harness preferred />);
    const preferredTrigger = screen.getByRole('button', { name: 'Open dialog' });
    preferredTrigger.focus();
    fireEvent.click(preferredTrigger);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Middle' }));
  });

  test('wraps Tab and Shift+Tab across enabled focusables and skips disabled controls', () => {
    render(<Harness preferred />);
    const trigger = screen.getByRole('button', { name: 'Open dialog' });
    trigger.focus();
    fireEvent.click(trigger);

    const first = screen.getByRole('button', { name: 'First' });
    const middle = screen.getByRole('button', { name: 'Middle' });
    const last = screen.getByRole('button', { name: 'Last' });
    expect(document.activeElement).toBe(middle);

    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    first.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);

    // Disabled controls are never part of the wrap cycle.
    expect((screen.getByRole('button', { name: 'Disabled' }) as HTMLButtonElement).disabled).toBe(true);
  });

  test('Escape closes only when canClose is true and calls onClose', () => {
    const onCloseSpy = jest.fn();
    const { unmount } = render(<Harness onCloseSpy={onCloseSpy} />);
    const trigger = screen.getByRole('button', { name: 'Open dialog' });
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCloseSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount();

    const lockedSpy = jest.fn();
    render(<Harness canClose={false} onCloseSpy={lockedSpy} />);
    const lockedTrigger = screen.getByRole('button', { name: 'Open dialog' });
    lockedTrigger.focus();
    fireEvent.click(lockedTrigger);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(lockedSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  test('restores focus to the trigger on close and locks body scroll while open', () => {
    document.body.style.overflow = 'scroll';
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Open dialog' });
    trigger.focus();
    fireEvent.click(trigger);
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe('scroll');
  });

  test('ref-counts nested dialog body scroll locks until the last dialog closes', () => {
    document.body.style.overflow = 'scroll';
    render(<NestedHarness />);
    const outerTrigger = screen.getByRole('button', { name: 'Open outer' });
    outerTrigger.focus();
    fireEvent.click(outerTrigger);
    expect(screen.getByRole('dialog', { name: 'Outer dialog' })).toBeTruthy();
    expect(document.body.style.overflow).toBe('hidden');

    const innerTrigger = screen.getByRole('button', { name: 'Open inner' });
    innerTrigger.focus();
    fireEvent.click(innerTrigger);
    expect(screen.getByRole('dialog', { name: 'Inner dialog' })).toBeTruthy();
    expect(document.body.style.overflow).toBe('hidden');

    // Escape targets only the topmost (inner) dialog.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Inner dialog' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Outer dialog' })).toBeTruthy();
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.activeElement).toBe(innerTrigger);

    // Closing the outer dialog releases the final lock and restores the trigger.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Outer dialog' })).toBeNull();
    expect(document.body.style.overflow).toBe('scroll');
    expect(document.activeElement).toBe(outerTrigger);
  });
});
