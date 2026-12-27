import { act, renderHook } from '@testing-library/react';
import {
  LIGHT_THEME_COLOR,
  THEME_CHANGE_EVENT,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  TWILIGHT_THEME_COLOR,
  applyThemeToDocument,
  getStoredThemePreference,
  resolveTheme,
  setThemePreference,
  useThemePreference,
  type ThemePreference,
} from './theme';

type MediaListener = (event: MediaQueryListEvent) => void;

interface MockMediaQueryList {
  matches: boolean;
  media: string;
  onchange: MediaListener | null;
  addEventListener: jest.Mock;
  removeEventListener: jest.Mock;
  addListener: jest.Mock;
  removeListener: jest.Mock;
  dispatchEvent: jest.Mock;
}

function installMatchMedia(initialMatches: boolean) {
  const listeners = new Set<MediaListener>();
  const mql: MockMediaQueryList = {
    matches: initialMatches,
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: jest.fn((event: string, listener: MediaListener) => {
      if (event === 'change') listeners.add(listener);
    }),
    removeEventListener: jest.fn((event: string, listener: MediaListener) => {
      if (event === 'change') listeners.delete(listener);
    }),
    addListener: jest.fn((listener: MediaListener) => {
      listeners.add(listener);
    }),
    removeListener: jest.fn((listener: MediaListener) => {
      listeners.delete(listener);
    }),
    dispatchEvent: jest.fn(),
  };

  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: jest.fn(() => mql),
  });

  const setMatches = (matches: boolean) => {
    mql.matches = matches;
    const event = { matches, media: mql.media } as MediaQueryListEvent;
    for (const listener of Array.from(listeners)) {
      listener(event);
    }
  };

  return { mql, setMatches, listeners };
}

function resetDocument() {
  document.documentElement.classList.remove('dark');
  document.documentElement.removeAttribute('data-theme');
  document
    .querySelectorAll('meta[name="theme-color"]')
    .forEach((meta) => meta.remove());
}

function ensureThemeColorMeta(): HTMLMetaElement {
  let meta = document.querySelector(
    'meta[name="theme-color"]',
  ) as HTMLMetaElement | null;
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    document.head.appendChild(meta);
  }
  return meta;
}

beforeEach(() => {
  // Reset the module-level in-memory fallback between tests.
  setThemePreference('light');
  window.localStorage.clear();
  resetDocument();
  ensureThemeColorMeta().setAttribute('content', '#000000');
  installMatchMedia(false);
});

afterEach(() => {
  jest.restoreAllMocks();
  window.localStorage.clear();
  resetDocument();
});

describe('theme script constants', () => {
  test('interpolates storage key and theme colors into the init script', () => {
    expect(LIGHT_THEME_COLOR).toBe('#f7f6fb');
    expect(TWILIGHT_THEME_COLOR).toBe('#161522');
    expect(THEME_INIT_SCRIPT).toContain(THEME_STORAGE_KEY);
    expect(THEME_INIT_SCRIPT).toContain(LIGHT_THEME_COLOR);
    expect(THEME_INIT_SCRIPT).toContain(TWILIGHT_THEME_COLOR);
  });
});

describe('getStoredThemePreference', () => {
  test('defaults to light when nothing is stored', () => {
    expect(getStoredThemePreference()).toBe('light');
  });

  test('returns valid stored preferences', () => {
    for (const pref of ['light', 'twilight', 'system'] as ThemePreference[]) {
      window.localStorage.setItem(THEME_STORAGE_KEY, pref);
      expect(getStoredThemePreference()).toBe(pref);
    }
  });

  test('falls back to light for invalid stored values', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'neon');
    expect(getStoredThemePreference()).toBe('light');
  });

  test('uses the in-memory fallback when localStorage throws', () => {
    setThemePreference('twilight');
    const getItem = jest
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new Error('storage blocked');
      });

    expect(getStoredThemePreference()).toBe('twilight');

    getItem.mockRestore();
  });

  test('keeps the in-memory preference when setItem throws', () => {
    const setItem = jest
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('quota exceeded');
      });

    expect(setThemePreference('twilight')).toBe('twilight');
    expect(getStoredThemePreference()).toBe('twilight');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    setItem.mockRestore();
  });
});

describe('resolveTheme', () => {
  test('explicit light and twilight ignore OS dark preference', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('light', false)).toBe('light');
    expect(resolveTheme('twilight', false)).toBe('twilight');
    expect(resolveTheme('twilight', true)).toBe('twilight');
  });

  test('system follows OS dark preference', () => {
    expect(resolveTheme('system', true)).toBe('twilight');
    expect(resolveTheme('system', false)).toBe('light');
  });
});

describe('applyThemeToDocument', () => {
  test('adds .dark, data-theme=twilight, and twilight meta color', () => {
    const resolved = applyThemeToDocument('twilight');
    expect(resolved).toBe('twilight');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.getAttribute('data-theme')).toBe('twilight');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(ensureThemeColorMeta().getAttribute('content')).toBe(
      TWILIGHT_THEME_COLOR,
    );
  });

  test('removes .dark and sets light data-theme and meta color', () => {
    document.documentElement.classList.add('dark');
    const resolved = applyThemeToDocument('light');
    expect(resolved).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(ensureThemeColorMeta().getAttribute('content')).toBe(
      LIGHT_THEME_COLOR,
    );
  });

  test('system resolves from matchMedia', () => {
    installMatchMedia(true);
    expect(applyThemeToDocument('system')).toBe('twilight');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');

    installMatchMedia(false);
    expect(applyThemeToDocument('system')).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  test('creates a theme-color meta tag if one is missing', () => {
    document
      .querySelectorAll('meta[name="theme-color"]')
      .forEach((meta) => meta.remove());
    applyThemeToDocument('twilight');
    expect(
      document
        .querySelector('meta[name="theme-color"]')
        ?.getAttribute('content'),
    ).toBe(TWILIGHT_THEME_COLOR);
  });
});

describe('setThemePreference', () => {
  test('persists, applies, and dispatches the theme change event', () => {
    const listener = jest.fn();
    window.addEventListener(THEME_CHANGE_EVENT, listener);

    const resolved = setThemePreference('twilight');

    expect(resolved).toBe('twilight');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('twilight');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(listener).toHaveBeenCalledTimes(1);
    const event = listener.mock.calls[0][0] as CustomEvent;
    expect(event.detail).toEqual({
      preference: 'twilight',
      resolvedTheme: 'twilight',
    });

    window.removeEventListener(THEME_CHANGE_EVENT, listener);
  });

  test('light stays applied even when OS prefers dark', () => {
    installMatchMedia(true);
    const resolved = setThemePreference('light');
    expect(resolved).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe('light');
  });
});

describe('THEME_INIT_SCRIPT', () => {
  function runInitScript() {
    // Execute the exact inline script string evaluated in <head>.
    new Function(THEME_INIT_SCRIPT)();
  }

  test('defaults to light when no preference is stored', () => {
    document.documentElement.classList.add('dark');
    installMatchMedia(true);
    runInitScript();
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(ensureThemeColorMeta().getAttribute('content')).toBe(
      LIGHT_THEME_COLOR,
    );
  });

  test('adds dark for stored twilight even when OS prefers light', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'twilight');
    installMatchMedia(false);
    runInitScript();
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.getAttribute('data-theme')).toBe('twilight');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(ensureThemeColorMeta().getAttribute('content')).toBe(
      TWILIGHT_THEME_COLOR,
    );
  });

  test('system follows matchMedia snapshot', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'system');
    installMatchMedia(true);
    runInitScript();
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    resetDocument();
    ensureThemeColorMeta();
    installMatchMedia(false);
    runInitScript();
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  test('explicit light ignores OS dark preference', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    installMatchMedia(true);
    runInitScript();
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  test('still applies the light default when localStorage throws', () => {
    document.documentElement.classList.add('dark');
    const getItem = jest
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new Error('storage blocked');
      });

    expect(() => runInitScript()).not.toThrow();
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(ensureThemeColorMeta().getAttribute('content')).toBe(
      LIGHT_THEME_COLOR,
    );

    getItem.mockRestore();
  });
});

describe('useThemePreference', () => {
  test('loads stored preference and applies it on mount', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'twilight');

    const { result } = renderHook(() => useThemePreference());

    expect(result.current.preference).toBe('twilight');
    expect(result.current.resolvedTheme).toBe('twilight');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  test('setPreference persists, applies, and syncs another hook consumer', () => {
    const first = renderHook(() => useThemePreference());
    const second = renderHook(() => useThemePreference());

    act(() => {
      first.result.current.setPreference('twilight');
    });

    expect(first.result.current.preference).toBe('twilight');
    expect(first.result.current.resolvedTheme).toBe('twilight');
    expect(second.result.current.preference).toBe('twilight');
    expect(second.result.current.resolvedTheme).toBe('twilight');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('twilight');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  test('syncs documentElement.style.colorScheme on mount and when toggled', () => {
    const { result } = renderHook(() => useThemePreference());
    expect(document.documentElement.style.colorScheme).toBe('light');

    act(() => {
      result.current.setPreference('twilight');
    });
    expect(document.documentElement.style.colorScheme).toBe('dark');

    act(() => {
      result.current.setPreference('light');
    });
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  test('explicit light does not flip when the OS changes to dark', () => {
    const media = installMatchMedia(false);
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');

    const { result } = renderHook(() => useThemePreference());
    expect(result.current.preference).toBe('light');

    act(() => {
      media.setMatches(true);
    });

    expect(result.current.preference).toBe('light');
    expect(result.current.resolvedTheme).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  test('system preference subscribes to OS changes and re-applies', () => {
    const media = installMatchMedia(false);
    window.localStorage.setItem(THEME_STORAGE_KEY, 'system');

    const { result } = renderHook(() => useThemePreference());
    expect(result.current.preference).toBe('system');
    expect(result.current.resolvedTheme).toBe('light');
    expect(media.mql.addEventListener).toHaveBeenCalledWith(
      'change',
      expect.any(Function),
    );

    act(() => {
      media.setMatches(true);
    });

    expect(result.current.resolvedTheme).toBe('twilight');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    act(() => {
      media.setMatches(false);
    });

    expect(result.current.resolvedTheme).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  test('switching from system to twilight stops tracking OS changes', () => {
    const media = installMatchMedia(false);
    window.localStorage.setItem(THEME_STORAGE_KEY, 'system');

    const { result } = renderHook(() => useThemePreference());

    act(() => {
      result.current.setPreference('twilight');
    });

    expect(result.current.preference).toBe('twilight');
    expect(result.current.resolvedTheme).toBe('twilight');

    act(() => {
      media.setMatches(false);
    });

    // Explicit twilight wins over a light OS change.
    expect(result.current.resolvedTheme).toBe('twilight');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  test('works with throwing localStorage using the in-memory fallback', () => {
    setThemePreference('twilight');
    const getItem = jest
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new Error('storage blocked');
      });
    const setItem = jest
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('storage blocked');
      });

    const { result } = renderHook(() => useThemePreference());

    expect(result.current.preference).toBe('twilight');
    expect(result.current.resolvedTheme).toBe('twilight');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    act(() => {
      result.current.setPreference('light');
    });
    expect(result.current.preference).toBe('light');
    expect(result.current.resolvedTheme).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    getItem.mockRestore();
    setItem.mockRestore();
  });

  test('valid cross-tab storage events update preference and fallback memory', () => {
    const { result } = renderHook(() => useThemePreference());
    expect(result.current.preference).toBe('light');

    act(() => {
      // Real browsers persist the updated key in localStorage before firing `storage`.
      window.localStorage.setItem(THEME_STORAGE_KEY, 'twilight');
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: THEME_STORAGE_KEY,
          newValue: 'twilight',
        }),
      );
    });

    expect(result.current.preference).toBe('twilight');
    expect(result.current.resolvedTheme).toBe('twilight');

    // Verify fallback memory was also updated if localStorage becomes unreadable later.
    const getItem = jest
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new Error('storage blocked');
      });
    expect(getStoredThemePreference()).toBe('twilight');
    getItem.mockRestore();
  });

  test('registers one listener set per consumer and cleans it up on unmount', () => {
    const media = installMatchMedia(false);
    const addSpy = jest.spyOn(window, 'addEventListener');
    const removeSpy = jest.spyOn(window, 'removeEventListener');

    const { unmount } = renderHook(() => useThemePreference());

    const themeAdds = addSpy.mock.calls.filter(
      ([type]) => type === THEME_CHANGE_EVENT,
    );
    const storageAdds = addSpy.mock.calls.filter(([type]) => type === 'storage');
    expect(themeAdds).toHaveLength(1);
    expect(storageAdds).toHaveLength(1);
    expect(media.mql.addEventListener).toHaveBeenCalledTimes(1);

    unmount();

    expect(removeSpy).toHaveBeenCalledWith(
      THEME_CHANGE_EVENT,
      themeAdds[0][1],
    );
    expect(removeSpy).toHaveBeenCalledWith('storage', storageAdds[0][1]);
    expect(media.mql.removeEventListener).toHaveBeenCalledWith(
      'change',
      expect.any(Function),
    );
  });
});
