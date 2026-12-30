import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { LayoutWithError } from '@/components/layout/LayoutWithError';

let mockPathname = '/';

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
}));

jest.mock('@/components/layout/GlobalErrorBanner', () => ({
  GlobalErrorBanner: () => <div data-testid="global-error-banner" />,
}));

jest.mock('@/components/layout/InstallHint', () => ({
  InstallHint: () => null,
}));

jest.mock('@/components/layout/BottomNav', () => ({
  BottomNav: () => <nav data-testid="bottom-nav" />,
}));

describe('LayoutWithError', () => {
  afterEach(() => {
    cleanup();
    mockPathname = '/';
  });

  test('renders a first-focusable skip link targeting a tabbable main target', () => {
    render(
      <LayoutWithError>
        <main id="main-content" tabIndex={-1}>
          Page content
        </main>
      </LayoutWithError>,
    );

    const skip = screen.getByRole('link', { name: 'Skip to main content' });
    const main = screen.getByRole('main');
    expect(skip.getAttribute('href')).toBe('#main-content');
    expect(skip.className).toContain('sr-only');
    expect(skip.className).toContain('focus:not-sr-only');
    expect(main.id).toBe('main-content');
    expect(main.getAttribute('tabindex')).toBe('-1');
    expect(
      skip.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const wrapper = main.parentElement!;
    expect(wrapper.className).toContain('pb-[calc(5.5rem+env(safe-area-inset-bottom))]');
    expect(wrapper.className).toContain('md:pb-8');
  });

  test('omits mobile bottom clearance on the login route', () => {
    mockPathname = '/login';
    render(
      <LayoutWithError>
        <main id="main-content" tabIndex={-1}>
          Login
        </main>
      </LayoutWithError>,
    );
    const wrapper = screen.getByRole('main').parentElement!;
    expect(wrapper.className).toContain('flex flex-1 flex-col');
    expect(wrapper.className).not.toContain('pb-[calc(5.5rem');
  });
});
