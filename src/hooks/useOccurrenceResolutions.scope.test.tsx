// ============================================================
// useOccurrenceResolutions.scope.test.tsx — Scope fence + events
// ============================================================

import React from 'react';
import type * as ReactNamespace from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { OccurrenceResolution } from '@/types';
import { publishAuthIdentity, type AuthIdentity } from '@/lib/auth-scope';
import { LAST_USER_STORAGE_KEY } from '@/lib/constants';
import {
  addConfirmedDueTransaction,
  getAllOccurrenceResolutions,
  skipOccurrence,
  DuplicateOccurrenceError,
} from '@/lib/idb';
import {
  useOccurrenceResolutions,
  OCCURRENCE_RESOLUTIONS_CHANGED_EVENT,
} from './useOccurrenceResolutions';

interface MockScope {
  readonly isScopeVerified: boolean;
  readonly identity: string;
  readonly generation: number;
  readonly authenticated: boolean;
}

const mockScopeListeners = new Set<() => void>();
let mockScope: MockScope = {
  isScopeVerified: false,
  identity: 'initial',
  generation: 0,
  authenticated: false,
};

const mockGetScope = () => mockScope;
const mockSubscribeScope = (listener: () => void) => {
  mockScopeListeners.add(listener);
  return () => {
    mockScopeListeners.delete(listener);
  };
};

function toAuthIdentity(scope: MockScope): AuthIdentity {
  return scope.isScopeVerified
    ? { state: 'authenticated', userId: scope.identity }
    : { state: 'unauthenticated' };
}

function mockPublishScope(next: Omit<MockScope, 'generation' | 'authenticated'>): void {
  const generation = publishAuthIdentity(
    toAuthIdentity({ ...next, generation: 0, authenticated: false }),
  );
  if (next.isScopeVerified) {
    localStorage.setItem(LAST_USER_STORAGE_KEY, next.identity);
  } else {
    localStorage.removeItem(LAST_USER_STORAGE_KEY);
  }
  mockScope = { ...next, generation, authenticated: next.isScopeVerified };
  for (const listener of [...mockScopeListeners]) listener();
}

jest.mock('@/context/TransactionContext', () => {
  const ReactModule = jest.requireActual<typeof ReactNamespace>('react');
  return {
    useTransactionContext: () => {
      const scope = ReactModule.useSyncExternalStore(
        mockSubscribeScope,
        mockGetScope,
        mockGetScope,
      );
      return {
        isScopeVerified: scope.isScopeVerified,
        authGeneration: scope.generation,
        refreshTransactions: jest.fn(async () => {}),
      };
    },
  };
});

jest.mock('@/context/AuthContext', () => {
  const ReactModule = jest.requireActual<typeof ReactNamespace>('react');
  return {
    useAuth: () => {
      const scope = ReactModule.useSyncExternalStore(
        mockSubscribeScope,
        mockGetScope,
        mockGetScope,
      );
      return {
        state: scope.authenticated ? 'authenticated' : 'unauthenticated',
        user: scope.authenticated ? { id: scope.identity } : null,
        authGeneration: scope.generation,
      };
    },
  };
});

jest.mock('@/lib/idb', () => {
  class MockDuplicateOccurrenceError extends Error {
    constructor(message = 'Duplicate') {
      super(message);
      this.name = 'DuplicateOccurrenceError';
    }
  }
  return {
    getAllOccurrenceResolutions: jest.fn(),
    addConfirmedDueTransaction: jest.fn(),
    skipOccurrence: jest.fn(),
    markOccurrenceAlreadyLogged: jest.fn(),
    restoreOccurrence: jest.fn(),
    DuplicateOccurrenceError: MockDuplicateOccurrenceError,
  };
});

const mockGetAll = getAllOccurrenceResolutions as jest.MockedFunction<
  typeof getAllOccurrenceResolutions
>;
const mockAdd = addConfirmedDueTransaction as jest.MockedFunction<
  typeof addConfirmedDueTransaction
>;
const mockSkip = skipOccurrence as jest.MockedFunction<typeof skipOccurrence>;

const OWNER_A = { isScopeVerified: true, identity: 'owner-a' };
const OWNER_B_REVOKED = { isScopeVerified: false, identity: 'owner-b' };
const OWNER_B_VERIFIED = { isScopeVerified: true, identity: 'owner-b' };

function makeResolution(
  id: string,
  occurrenceKey: string,
  status: 'logged' | 'skipped' = 'skipped',
): OccurrenceResolution {
  return {
    id,
    occurrenceKey,
    sourceKind: 'template',
    sourceId: 'tpl-1',
    dueDate: '2026-03-15',
    status,
    transactionId: status === 'logged' ? 'tx-1' : null,
    resolvedAt: 1,
    createdAt: 1,
    updatedAt: 1,
  };
}

type OccurrencesHook = ReturnType<typeof useOccurrenceResolutions>;
interface RenderSnapshot {
  readonly hook: OccurrencesHook;
  readonly scope: MockScope;
}

function OccurrencesProbe({
  onRender,
}: {
  onRender: (snapshot: RenderSnapshot) => void;
}): React.ReactElement {
  const hook = useOccurrenceResolutions();
  onRender({ hook, scope: mockGetScope() });
  return (
    <ul>
      {hook.resolutions.map((resolution) => (
        <li key={resolution.id}>{resolution.occurrenceKey}</li>
      ))}
    </ul>
  );
}

const SKIP_INPUT = {
  occurrenceKey: 'template:tpl-1:2026-03-15',
  sourceKind: 'template' as const,
  sourceId: 'tpl-1',
  dueDate: '2026-03-15',
};

describe('useOccurrenceResolutions auth-scope isolation', () => {
  beforeEach(() => {
    mockScopeListeners.clear();
    mockPublishScope({ isScopeVerified: false, identity: 'initial' });
    mockGetAll.mockReset();
    mockAdd.mockReset();
    mockSkip.mockReset();
  });

  afterEach(() => {
    cleanup();
    jest.restoreAllMocks();
  });

  it('does not leak owner A resolutions on the first render after revocation', async () => {
    mockGetAll.mockResolvedValue([makeResolution('a', 'owner-a-key')]);
    mockPublishScope(OWNER_A);
    const renders: RenderSnapshot[] = [];
    render(<OccurrencesProbe onRender={(snapshot) => renders.push(snapshot)} />);
    await waitFor(() => expect(screen.getByText('owner-a-key')).toBeTruthy());

    act(() => mockPublishScope(OWNER_B_REVOKED));
    await waitFor(() => expect(screen.queryByText('owner-a-key')).toBeNull());
    expect(
      renders.some(
        (render) =>
          (!render.scope.isScopeVerified || render.scope.identity !== OWNER_A.identity) &&
          render.hook.resolutions.some((r) => r.occurrenceKey === 'owner-a-key'),
      ),
    ).toBe(false);
  });

  it('ignores stale owner A mutations after the identity generation changes', async () => {
    mockGetAll.mockResolvedValue([]);
    mockPublishScope(OWNER_A);
    const renders: RenderSnapshot[] = [];
    render(<OccurrencesProbe onRender={(snapshot) => renders.push(snapshot)} />);
    await waitFor(() => expect(renders[renders.length - 1].hook.isLoading).toBe(false));
    const savedHook = renders[renders.length - 1].hook;

    act(() => mockPublishScope(OWNER_B_VERIFIED));
    await act(async () => {
      await savedHook.skipOccurrence(SKIP_INPUT).catch(() => {});
    });
    expect(mockSkip).not.toHaveBeenCalled();
  });

  it('broadcasts announcements and updates sibling consumers without reload', async () => {
    const initial = makeResolution('a', 'template:tpl-1:2026-03-15', 'skipped');
    const skipped = { ...initial };
    mockGetAll
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValue([skipped]);
    mockSkip.mockResolvedValue(skipped);
    mockPublishScope(OWNER_A);
    const rendersA: RenderSnapshot[] = [];
    const rendersB: RenderSnapshot[] = [];
    render(
      <>
        <OccurrencesProbe onRender={(snapshot) => rendersA.push(snapshot)} />
        <OccurrencesProbe onRender={(snapshot) => rendersB.push(snapshot)} />
      </>,
    );
    await waitFor(() =>
      expect(rendersB[rendersB.length - 1].hook.isLoading).toBe(false),
    );

    const events: Array<{ announcement?: string; resolutions?: OccurrenceResolution[] }> = [];
    const listener = (event: Event) => {
      events.push(
        (event as CustomEvent<{ announcement?: string; resolutions?: OccurrenceResolution[] }>).detail,
      );
    };
    window.addEventListener(OCCURRENCE_RESOLUTIONS_CHANGED_EVENT, listener);
    try {
      await act(async () => {
        await rendersA[rendersA.length - 1].hook.skipOccurrence(
          SKIP_INPUT,
          'Skipped “Internet Bill” for 2026-03-15.',
        );
      });
      expect(rendersB[rendersB.length - 1].hook.resolutions).toEqual([skipped]);
      expect(events[0]).toMatchObject({
        announcement: 'Skipped “Internet Bill” for 2026-03-15.',
        resolutions: [skipped],
      });
    } finally {
      window.removeEventListener(OCCURRENCE_RESOLUTIONS_CHANGED_EVENT, listener);
    }

    mockGetAll.mockResolvedValue([{ ...initial, status: 'logged', transactionId: 'tx-9' }]);
    const readsBeforeSync = mockGetAll.mock.calls.length;
    act(() => {
      window.dispatchEvent(new Event('sync-complete'));
    });
    await waitFor(() =>
      expect(mockGetAll.mock.calls.length).toBeGreaterThan(readsBeforeSync),
    );
  });

  it('preserves DuplicateOccurrenceError for the caller without poisoning hook state', async () => {
    mockGetAll.mockResolvedValue([]);
    mockAdd.mockRejectedValue(
      new DuplicateOccurrenceError(
        'This occurrence was already logged. Detach to save as a separate transaction.',
      ),
    );
    mockPublishScope(OWNER_A);
    const renders: RenderSnapshot[] = [];
    render(<OccurrencesProbe onRender={(snapshot) => renders.push(snapshot)} />);
    await waitFor(() => expect(renders[renders.length - 1].hook.isLoading).toBe(false));

    let caught: unknown;
    await act(async () => {
      try {
        await renders[renders.length - 1].hook.addConfirmedDueTransaction(
          {
            amount: 100,
            date: '2026-03-15',
            type: 'expense',
            category: 'Food',
            fromAccount: 'acct-1',
            toAccount: null,
          },
          SKIP_INPUT,
        );
      } catch (error) {
        caught = error;
      }
    });
    expect(caught).toBeInstanceOf(DuplicateOccurrenceError);
    expect((caught as Error).message).toMatch(/already logged/);
    expect(renders[renders.length - 1].hook.error).toBeNull();
  });
});
