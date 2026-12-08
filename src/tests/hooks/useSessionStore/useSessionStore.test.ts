import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSessionStore } from '@/hooks/useSessionStore';
import { analyticsClient, captureAnalyticsEvent } from '@/lib/posthog';
import { api, axiosApi } from '@/services/api/api';
import { sessionService } from '@/services/session/sessionService';
import {
  failWithNetworkError,
  respondWith,
} from '@/tests/helpers/axiosAdapter';
import { MOCK_GLOBAL_PROPERTIES } from '@/tests/helpers/posthogMock';
import type { IUser } from '@/types/user/types';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/lib/posthog', async () =>
  (await import('@/tests/helpers/posthogMock')).createPosthogMock()
);

const defaultAdapter = axiosApi.defaults.adapter;

const MARIA: IUser = {
  id: 'b6f1c7a2-0000-4000-8000-000000000001',
  name: 'Maria Silva',
  email: 'maria@example.com',
  image: null,
  permissions: ['backoffice.roles.read', 'backoffice.roles.update'],
  idleTimeoutMinutes: 30,
};

beforeEach(() => {
  // O SDK guarda a mesma pessoa da sessão: o identify não troca ninguém.
  vi.mocked(analyticsClient.getDistinctId).mockReturnValue(MARIA.id);
  useSessionStore.setState({ user: MARIA });
});

afterEach(() => {
  axiosApi.defaults.adapter = defaultAdapter;
  useSessionStore.setState({ user: null });
  vi.mocked(toast.error).mockClear();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function callOrder(mock: { mock: { invocationCallOrder: number[] } }): number {
  return mock.mock.invocationCallOrder.at(0) ?? Number.NaN;
}

function expectNoIdentityChange(): void {
  expect(analyticsClient.identify).not.toHaveBeenCalled();
  expect(analyticsClient.reset).not.toHaveBeenCalled();
  expect(captureAnalyticsEvent).not.toHaveBeenCalled();
}

describe('useSessionStore.setUser: identidade no analytics', () => {
  it('com usuário, identifica pelo id e registra is_internal, sem evento', () => {
    useSessionStore
      .getState()
      .setUser({ ...MARIA, companyId: 'c0ffee00-0000-4000-8000-000000000001' });

    const expected = {
      is_internal: false,
      company_id: 'c0ffee00-0000-4000-8000-000000000001',
    };
    expect(analyticsClient.identify).toHaveBeenCalledWith(MARIA.id, expected);
    expect(analyticsClient.register).toHaveBeenCalledWith(expected);
    expect(analyticsClient.reset).not.toHaveBeenCalled();
    expect(captureAnalyticsEvent).not.toHaveBeenCalled();
  });

  it('com null, reseta e registra de novo as globais do init', () => {
    useSessionStore.getState().setUser(null);

    expect(analyticsClient.reset).toHaveBeenCalledTimes(1);
    expect(analyticsClient.register).toHaveBeenCalledWith(
      MOCK_GLOBAL_PROPERTIES
    );
    expect(captureAnalyticsEvent).not.toHaveBeenCalled();
  });
});

// F1 ("Sair"), F2 (inatividade) e F3 (logout em outra aba) chegam todos ao
// `signOut` do store.
describe('useSessionStore.signOut: identidade no analytics', () => {
  it('emite user_signed_out depois do logout no servidor e antes do reset', async () => {
    const signOut = vi
      .spyOn(sessionService, 'signOut')
      .mockResolvedValue({ success: true });

    await useSessionStore.getState().signOut();

    expect(captureAnalyticsEvent).toHaveBeenCalledTimes(1);
    expect(captureAnalyticsEvent).toHaveBeenCalledWith('user_signed_out', {
      ...MOCK_GLOBAL_PROPERTIES,
      is_internal: false,
    });
    expect(analyticsClient.reset).toHaveBeenCalled();
    expect(callOrder(signOut)).toBeLessThan(
      callOrder(vi.mocked(captureAnalyticsEvent))
    );
    expect(callOrder(vi.mocked(captureAnalyticsEvent))).toBeLessThan(
      callOrder(vi.mocked(analyticsClient.reset))
    );
    expect(useSessionStore.getState().user).toBeNull();
  });

  it('com o servidor falhando, a sessão local acaba: evento e reset saem igual', async () => {
    vi.spyOn(sessionService, 'signOut').mockRejectedValue(new Error('offline'));

    await expect(useSessionStore.getState().signOut()).rejects.toThrow(
      'offline'
    );

    expect(captureAnalyticsEvent).toHaveBeenCalledWith(
      'user_signed_out',
      expect.objectContaining({ is_internal: false })
    );
    expect(callOrder(vi.mocked(captureAnalyticsEvent))).toBeLessThan(
      callOrder(vi.mocked(analyticsClient.reset))
    );
  });

  it('track: false (logout vindo de outra aba): reseta sem emitir user_signed_out', async () => {
    vi.spyOn(sessionService, 'signOut').mockResolvedValue({ success: true });

    await useSessionStore.getState().signOut({ track: false });

    expect(captureAnalyticsEvent).not.toHaveBeenCalled();
    expect(analyticsClient.reset).toHaveBeenCalled();
    expect(useSessionStore.getState().user).toBeNull();
  });

  it('sem usuário em memória, reseta sem emitir user_signed_out', async () => {
    useSessionStore.setState({ user: null });
    vi.spyOn(sessionService, 'signOut').mockResolvedValue({ success: true });

    await useSessionStore.getState().signOut();

    expect(captureAnalyticsEvent).not.toHaveBeenCalled();
    expect(analyticsClient.reset).toHaveBeenCalled();
  });
});

// F6: um 401 numa chamada qualquer não zera a sessão hoje, e o analytics
// também não muda de identidade (Fora do escopo do ADA-1.6).
describe('401 em outra chamada (F6)', () => {
  it('não reseta nem identifica', async () => {
    axiosApi.defaults.adapter = respondWith(401, {
      message: 'Sessão expirada.',
    });

    await expect(api.get('/client/roles')).rejects.toThrow();

    expect(useSessionStore.getState().user).toBe(MARIA);
    expectNoIdentityChange();
  });
});

// `refreshUser` pelo cliente `api` real (interceptors e `.parse`), sem rede:
// relê a pessoa da sessão depois de uma gravação que mudou as permissões dela.
describe('useSessionStore.refreshUser', () => {
  it('troca a pessoa da sessão pela relida, com as permissões novas', async () => {
    const reread = { ...MARIA, permissions: ['backoffice.roles.read'] };
    axiosApi.defaults.adapter = respondWith(200, { user: reread });

    await useSessionStore.getState().refreshUser();

    expect(useSessionStore.getState().user).toEqual(reread);
    // Mesmo usuário: identify repetido, sem evento e sem reset.
    expect(analyticsClient.identify).toHaveBeenCalledWith(MARIA.id, {
      is_internal: false,
    });
    expect(analyticsClient.reset).not.toHaveBeenCalled();
    expect(captureAnalyticsEvent).not.toHaveBeenCalled();
  });

  // A gravação já teve o toast dela: a falha da releitura não soma outro, não
  // encerra a sessão e não rejeita.
  it.each([
    [
      'sem sessão (401)',
      respondWith(401, { message: 'Sessão expirada.' }),
      401,
    ],
    [
      'servidor com erro (5xx)',
      respondWith(503, { message: 'Serviço indisponível.' }),
      503,
    ],
    ['servidor fora (rede)', failWithNetworkError(), undefined],
  ])(
    '%s: mantém a sessão, sem toast e sem sair',
    async (_, adapter, status) => {
      axiosApi.defaults.adapter = adapter;
      const info = vi
        .spyOn(console, 'info')
        .mockImplementation(() => undefined);
      const signOut = vi.spyOn(sessionService, 'signOut');

      await expect(
        useSessionStore.getState().refreshUser()
      ).resolves.toBeUndefined();

      expect(useSessionStore.getState().user).toBe(MARIA);
      expect(toast.error).not.toHaveBeenCalled();
      expect(signOut).not.toHaveBeenCalled();
      expect(info).toHaveBeenCalledWith(
        'Não foi possível reler as permissões da sessão.',
        { status }
      );
      // F5: a falha da releitura não muda a identidade no analytics.
      expectNoIdentityChange();
    }
  );

  it('resposta fora do contrato: mantém a sessão e registra como inesperada', async () => {
    axiosApi.defaults.adapter = respondWith(200, { user: { id: MARIA.id } });
    const error = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    await useSessionStore.getState().refreshUser();

    expect(useSessionStore.getState().user).toBe(MARIA);
    expect(toast.error).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
      'Resposta inesperada ao reler a sessão.',
      expect.anything()
    );
  });

  // A sessão saiu (inatividade, "Sair") enquanto a leitura corria.
  it('não devolve a sessão que saiu durante a leitura', async () => {
    axiosApi.defaults.adapter = async (config) => {
      useSessionStore.setState({ user: null });
      return respondWith(200, { user: MARIA })(config);
    };

    await useSessionStore.getState().refreshUser();

    expect(useSessionStore.getState().user).toBeNull();
  });
});
