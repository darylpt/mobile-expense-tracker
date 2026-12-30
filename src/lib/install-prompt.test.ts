import {
  INSTALL_HINT_DISMISSED_STORAGE_KEY,
  dismissInstallHint,
  isInstallHintDismissed,
  isIosOrSafariLike,
  isStandaloneDisplay,
} from './install-prompt';

afterEach(() => {
  localStorage.clear();
  jest.restoreAllMocks();
});

test('isIosOrSafariLike identifies iOS/iPadOS and Safari-like user agents only', () => {
  expect(
    isIosOrSafariLike(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    ),
  ).toBe(true);
  expect(
    isIosOrSafariLike(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    ),
  ).toBe(true);
  expect(
    isIosOrSafariLike(
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    ),
  ).toBe(false);
  // iPadOS desktop UA with touch points.
  Object.defineProperty(navigator, 'maxTouchPoints', {
    value: 5,
    configurable: true,
  });
  expect(
    isIosOrSafariLike(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    ),
  ).toBe(true);
  Object.defineProperty(navigator, 'maxTouchPoints', {
    value: 0,
    configurable: true,
  });
});

test('isStandaloneDisplay checks display-mode standalone and navigator.standalone', () => {
  const originalMatchMedia = window.matchMedia;
  try {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({
        matches: query === '(display-mode: standalone)',
        media: query,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        addListener: jest.fn(),
        removeListener: jest.fn(),
        dispatchEvent: jest.fn(),
        onchange: null,
      }),
    });
    expect(isStandaloneDisplay()).toBe(true);
  } finally {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: originalMatchMedia,
    });
  }

  Object.defineProperty(window.navigator, 'standalone', {
    configurable: true,
    value: true,
  });
  // jsdom's matchMedia is absent; navigator.standalone alone suppresses.
  expect(isStandaloneDisplay()).toBe(true);
  Object.defineProperty(window.navigator, 'standalone', {
    configurable: true,
    value: undefined,
  });
});

test('dismissal persists device-locally and survives storage failures gracefully', () => {
  expect(isInstallHintDismissed()).toBe(false);
  dismissInstallHint();
  expect(localStorage.getItem(INSTALL_HINT_DISMISSED_STORAGE_KEY)).toBe('1');
  expect(isInstallHintDismissed()).toBe(true);

  const spy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('quota');
  });
  expect(() => dismissInstallHint()).not.toThrow();
  spy.mockRestore();

  const getSpy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  expect(isInstallHintDismissed()).toBe(false);
  getSpy.mockRestore();
});
