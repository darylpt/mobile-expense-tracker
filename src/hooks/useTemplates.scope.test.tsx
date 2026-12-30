// ============================================================
// useTemplates.scope.test.tsx — Auth-scope isolation & cross-consumer sync
// ============================================================

import React from 'react';
import type * as ReactNamespace from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { TransactionTemplate } from '@/types';
import { publishAuthIdentity, type AuthIdentity } from '@/lib/auth-scope';
import { LAST_USER_STORAGE_KEY } from '@/lib/constants';
import {
  addTransactionTemplate,
  getAllTransactionTemplates,
} from '@/lib/idb';
import { useTemplates, TEMPLATES_CHANGED_EVENT } from './useTemplates';

interface MockScope {
  readonly isScopeVerified: boolean;
  readonly identity: string;
  readonly generation: number;
  readonly authenticated: boolean;
  readonly authState?: 'disabled';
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
  const generation = publishAuthIdentity(toAuthIdentity({ ...next, generation: 0, authenticated: false }));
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
        state:
          scope.authState ?? (scope.authenticated ? 'authenticated' : 'unauthenticated'),
        user: scope.authenticated ? { id: scope.identity } : null,
        authGeneration: scope.generation,
      };
    },
  };
});

jest.mock('@/lib/idb', () => ({
  getAllTransactionTemplates: jest.fn(),
  addTransactionTemplate: jest.fn(),
  updateTransactionTemplate: jest.fn(),
  deleteTransactionTemplate: jest.fn(),
  moveTransactionTemplateTo: jest.fn(),
}));

const mockGetAll = getAllTransactionTemplates as jest.MockedFunction<
  typeof getAllTransactionTemplates
>;
const mockAdd = addTransactionTemplate as jest.MockedFunction<
  typeof addTransactionTemplate
>;

const OWNER_A = { isScopeVerified: true, identity: 'owner-a' };
const OWNER_B_REVOKED = { isScopeVerified: false, identity: 'owner-b' };
const OWNER_B_VERIFIED = { isScopeVerified: true, identity: 'owner-b' };

function makeTemplate(id: string, name: string): TransactionTemplate {
  return {
    id,
    name,
    type: 'expense',
    entryKind: 'standard',
    amount: 100,
    category: 'Food',
    categoryId: null,
    fromAccount: 'acct-1',
    toAccount: null,
    description: '',
    feeAmount: 0,
    feeCategory: null,
    feeCategoryId: null,
    schedule: null,
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
  };
}

type TemplatesHook = ReturnType<typeof useTemplates>;

interface RenderSnapshot {
  readonly hook: TemplatesHook;
  readonly scope: MockScope;
}

function TemplatesProbe({
  onRender,
}: {
  onRender: (snapshot: RenderSnapshot) => void;
}): React.ReactElement {
  const hook = useTemplates();
  onRender({ hook, scope: mockGetScope() });
  return (
    <ul>
      {hook.templates.map((template) => (
        <li key={template.id}>{template.name}</li>
      ))}
    </ul>
  );
}

describe('useTemplates auth-scope isolation', () => {
  beforeEach(() => {
    mockScopeListeners.clear();
    mockPublishScope({ isScopeVerified: false, identity: 'initial' });
    mockGetAll.mockReset();
    mockAdd.mockReset();
  });

  afterEach(() => {
    cleanup();
    jest.restoreAllMocks();
  });

  it('does not expose the previous owner templates on the first render after scope revocation', async () => {
    const templateA = makeTemplate('a', 'Owner A Template');
    mockGetAll.mockResolvedValue([templateA]);
    mockPublishScope(OWNER_A);
    const renders: RenderSnapshot[] = [];
    render(<TemplatesProbe onRender={(snapshot) => renders.push(snapshot)} />);
    await waitFor(() => expect(screen.getByText('Owner A Template')).toBeTruthy());

    act(() => mockPublishScope(OWNER_B_REVOKED));
    await waitFor(() => expect(screen.queryByText('Owner A Template')).toBeNull());

    const leaked = renders.filter(
      (render) =>
        (!render.scope.isScopeVerified || render.scope.identity !== OWNER_A.identity) &&
        render.hook.templates.some((template) => template.name === 'Owner A Template'),
    );
    expect(leaked).toEqual([]);
  });

  it('ignores late owner A reads after the identity generation changes and fences saved callbacks', async () => {
    const templateA = makeTemplate('a', 'Owner A Template');
    const templateB = makeTemplate('b', 'Owner B Template');
    const pendingRead = Promise.withResolvers<TransactionTemplate[]>();
    mockGetAll.mockReturnValueOnce(pendingRead.promise).mockResolvedValue([templateB]);
    mockPublishScope(OWNER_A);
    const renders: RenderSnapshot[] = [];
    render(<TemplatesProbe onRender={(snapshot) => renders.push(snapshot)} />);
    const savedHook = renders[renders.length - 1].hook;

    await act(async () => {
      mockPublishScope(OWNER_B_VERIFIED);
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByText('Owner B Template')).toBeTruthy());

    await act(async () => {
      pendingRead.resolve([templateA]);
      await Promise.resolve();
    });
    expect(
      renders.some(
        (render) =>
          render.scope.identity !== OWNER_A.identity &&
          render.hook.templates.some((template) => template.name === 'Owner A Template'),
      ),
    ).toBe(false);

    await act(async () => {
      await savedHook.addTemplate({
        name: 'Stale',
        type: 'expense',
        entryKind: 'standard',
        amount: null,
        category: 'Food',
        categoryId: null,
        fromAccount: 'acct-1',
        toAccount: null,
        description: '',
        feeAmount: 0,
        feeCategory: null,
        feeCategoryId: null,
        schedule: null,
      }).catch(() => {});
    });
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('refreshes on sync-complete and propagates same-session mutations to sibling instances', async () => {
    const templateA = makeTemplate('a', 'Owner A Template');
    const templateNew = makeTemplate('new', 'New Template');
    mockGetAll
      .mockResolvedValueOnce([templateA])
      .mockResolvedValueOnce([templateA])
      .mockResolvedValue([templateA, templateNew]);
    mockPublishScope(OWNER_A);
    const rendersA: RenderSnapshot[] = [];
    const rendersB: RenderSnapshot[] = [];
    render(
      <>
        <TemplatesProbe onRender={(snapshot) => rendersA.push(snapshot)} />
        <TemplatesProbe onRender={(snapshot) => rendersB.push(snapshot)} />
      </>,
    );
    await waitFor(() =>
      expect(rendersB[rendersB.length - 1].hook.templates).toHaveLength(1),
    );

    mockAdd.mockResolvedValue(templateNew);
    await act(async () => {
      await rendersA[rendersA.length - 1].hook.addTemplate({
        name: 'New Template',
        type: 'expense',
        entryKind: 'standard',
        amount: 100,
        category: 'Food',
        categoryId: null,
        fromAccount: 'acct-1',
        toAccount: null,
        description: '',
        feeAmount: 0,
        feeCategory: null,
        feeCategoryId: null,
        schedule: null,
      });
    });
    expect(rendersB[rendersB.length - 1].hook.templates.map((t) => t.name)).toEqual([
      'Owner A Template',
      'New Template',
    ]);

    // Explicit event with templates updates consumers without a re-read.
    const callsBeforeEvent = mockGetAll.mock.calls.length;
    act(() => {
      window.dispatchEvent(
        new CustomEvent(TEMPLATES_CHANGED_EVENT, {
          detail: { templates: [templateNew] },
        }),
      );
    });
    await waitFor(() =>
      expect(rendersB[rendersB.length - 1].hook.templates.map((t) => t.name)).toEqual([
        'New Template',
      ]),
    );
    expect(mockGetAll.mock.calls.length).toBe(callsBeforeEvent);

    // sync-complete triggers a fresh read for mounted consumers.
    mockGetAll.mockResolvedValue([templateNew, templateA]);
    const callsBeforeSync = mockGetAll.mock.calls.length;
    act(() => {
      window.dispatchEvent(new Event('sync-complete'));
    });
    await waitFor(() => expect(mockGetAll.mock.calls.length).toBeGreaterThan(callsBeforeSync));
  });
});
