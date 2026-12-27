import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Button } from '@/components/common/Button';

describe('Button', () => {
  afterEach(cleanup);

  test('uses focus-visible ring and readable disabled tokens instead of opacity-50', () => {
    render(
      <>
        <Button variant="primary">Save</Button>
        <Button variant="danger" disabled>
          Delete
        </Button>
        <Button variant="secondary" isLoading>
          Working
        </Button>
      </>,
    );

    const save = screen.getByRole('button', { name: 'Save' });
    expect(save.getAttribute('type')).toBe('button');
    expect(save.className).toContain('focus-visible:outline-none');
    expect(save.className).toContain('focus-visible:ring-2');
    expect(save.className).toContain('focus-visible:ring-[var(--accent-ring)]');
    expect(save.className).not.toContain('disabled:opacity-50');

    const danger = screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement;
    expect(danger.disabled).toBe(true);
    expect(danger.className).toContain('disabled:cursor-not-allowed');
    expect(danger.className).toContain('disabled:bg-[var(--surface-disabled)]');
    expect(danger.className).toContain('disabled:text-[var(--ink-disabled)]');
    expect(danger.className).toContain('disabled:opacity-100');
    expect(danger.className).toContain('bg-[var(--semantic-danger-fill)]');

    const loading = screen.getByRole('button', { name: 'Working' }) as HTMLButtonElement;
    expect(loading.disabled).toBe(true);
    expect(loading.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  });

  test('does not invoke onClick while disabled or loading', () => {
    const onClick = jest.fn();
    render(
      <>
        <Button disabled onClick={onClick}>
          Disabled
        </Button>
        <Button isLoading onClick={onClick}>
          Loading
        </Button>
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Disabled' }));
    fireEvent.click(screen.getByRole('button', { name: 'Loading' }));
    expect(onClick).not.toHaveBeenCalled();
  });
});
