import React from 'react';
import { cleanup, render } from '@testing-library/react';
import {
  ServiceWorkerRegistration,
  getServiceWorkerUrl,
  shouldRegisterServiceWorker,
} from '../ServiceWorkerRegistration';
import { APP_VERSION } from '@/lib/version';

afterEach(cleanup);

test('service worker URL is versioned from the app version', () => {
  expect(getServiceWorkerUrl()).toBe(`/sw.js?v=${encodeURIComponent(APP_VERSION)}`);
  expect(getServiceWorkerUrl('0.38.0')).toBe('/sw.js?v=0.38.0');
});

test('service worker registration is production-only', () => {
  expect(shouldRegisterServiceWorker('production')).toBe(true);
  expect(shouldRegisterServiceWorker('development')).toBe(false);
  expect(shouldRegisterServiceWorker('test')).toBe(false);
  expect(shouldRegisterServiceWorker(undefined)).toBe(false);
});

test('component renders nothing and skips registration outside production', () => {
  const register = jest.fn();
  const originalServiceWorker = Object.getOwnPropertyDescriptor(
    window.navigator,
    'serviceWorker',
  );
  Object.defineProperty(window.navigator, 'serviceWorker', {
    configurable: true,
    value: { register },
  });
  try {
    const { container } = render(<ServiceWorkerRegistration />);
    expect(container.innerHTML).toBe('');
    expect(register).not.toHaveBeenCalled();
  } finally {
    if (originalServiceWorker) {
      Object.defineProperty(window.navigator, 'serviceWorker', originalServiceWorker);
    } else {
      delete (window.navigator as unknown as Record<string, unknown>).serviceWorker;
    }
  }
});
