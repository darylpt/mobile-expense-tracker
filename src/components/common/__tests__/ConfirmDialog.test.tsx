import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';

describe('ConfirmDialog', () => {
  afterEach(() => {
    cleanup();
    document.body.style.overflow = '';
  });

  test('renders a themed portal alertdialog with wired title/description ids, focused Cancel, and min touch targets', () => {
    const onConfirm = jest.fn();
    const onCancel = jest.fn();
    const { container } = render(
      <ConfirmDialog
        open
        title="Delete Transaction"
        description="This transaction will be permanently removed."
        confirmLabel="Delete Transaction"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    expect(container.firstChild).toBeNull();
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('tabindex')).toBe('-1');

    const titleId = dialog.getAttribute('aria-labelledby');
    const descriptionId = dialog.getAttribute('aria-describedby');
    expect(titleId).toBeTruthy();
    expect(descriptionId).toBeTruthy();
    expect(document.getElementById(titleId!)?.textContent).toBe('Delete Transaction');
    expect(document.getElementById(descriptionId!)?.textContent).toBe(
      'This transaction will be permanently removed.',
    );

    const backdrop = screen.getByTestId('confirm-dialog-backdrop');
    expect(backdrop.className).toContain('cursor-default');
    expect(backdrop.className).toContain('fixed inset-0');
    expect(backdrop.className).toContain('bg-black/50');
    expect(backdrop.className).not.toContain('ink-primary');

    const cancel = screen.getByTestId('confirm-dialog-cancel');
    const confirm = screen.getByTestId('confirm-dialog-confirm');
    expect(cancel.textContent).toBe('Cancel');
    expect(cancel.className).toContain('min-h-11');
    expect(cancel.className).toContain('bg-[var(--surface-subtle)]');
    expect(confirm.textContent).toBe('Delete Transaction');
    expect(confirm.className).toContain('min-h-11');
    expect(confirm.className).toContain('bg-[var(--semantic-danger-fill)]');
    expect(confirm.getAttribute('type')).toBe('button');
    expect(document.activeElement).toBe(cancel);

    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.click(backdrop);
    expect(onCancel).toHaveBeenCalledTimes(2);

    fireEvent.click(dialog);
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  test('supports the primary variant and explicit labels', () => {
    render(
      <ConfirmDialog
        open
        title="Confirm action"
        description="Proceed?"
        confirmLabel="Save Changes"
        cancelLabel="Go Back"
        variant="primary"
        onConfirm={jest.fn()}
        onCancel={jest.fn()}
      />,
    );

    expect(screen.getByTestId('confirm-dialog-cancel').textContent).toBe('Go Back');
    const confirm = screen.getByTestId('confirm-dialog-confirm');
    expect(confirm.textContent).toBe('Save Changes');
    expect(confirm.className).toContain('bg-[var(--accent-primary)]');
  });

  test('locks dismissal and confirmation while isLoading is true', () => {
    const onConfirm = jest.fn();
    const onCancel = jest.fn();
    render(
      <ConfirmDialog
        open
        title="Delete Account"
        description="This cannot be undone."
        confirmLabel="Delete Account"
        isLoading
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    const dialog = screen.getByRole('alertdialog');
    expect(dialog.getAttribute('aria-busy')).toBe('true');
    const cancel = screen.getByTestId('confirm-dialog-cancel') as HTMLButtonElement;
    const confirm = screen.getByTestId('confirm-dialog-confirm') as HTMLButtonElement;
    expect(cancel.disabled).toBe(true);
    expect(confirm.disabled).toBe(true);
    expect(confirm.getAttribute('aria-busy')).toBe('true');

    fireEvent.click(confirm);
    fireEvent.click(cancel);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByTestId('confirm-dialog-backdrop'));

    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toBeTruthy();
  });
});
