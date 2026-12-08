import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  captureUserEvent,
  identifyAnalyticsUser,
  resetAnalyticsUser,
} from '@/lib/analyticsUser';
import {
  analyticsClient,
  buildGlobalProperties,
  captureAnalyticsEvent,
} from '@/lib/posthog';
import { MOCK_GLOBAL_PROPERTIES } from '@/tests/helpers/posthogMock';
import type { IUser } from '@/types/user/types';

vi.mock('@/lib/posthog', async () =>
  (await import('@/tests/helpers/posthogMock')).createPosthogMock()
);

const MARIA: IUser = {
  id: 'b6f1c7a2-0000-4000-8000-000000000001',
  name: 'Maria Silva',
  email: 'maria@example.com',
  image: null,
  permissions: [],
  idleTimeoutMinutes: 30,
  companyId: 'c0ffee00-0000-4000-8000-000000000001',
};

afterEach(() => {
  vi.clearAllMocks();
});

describe('identifyAnalyticsUser', () => {
  it('identifica pelo id com is_internal e company_id, sem nome nem e-mail', () => {
    identifyAnalyticsUser(MARIA);

    const expected = { is_internal: false, company_id: MARIA.companyId };
    expect(analyticsClient.identify).toHaveBeenCalledWith(MARIA.id, expected);
    expect(analyticsClient.register).toHaveBeenCalledWith(expected);
    expect(analyticsClient.unregister).not.toHaveBeenCalled();
  });

  describe('troca de pessoa', () => {
    const OTHER_ID = 'a1b2c3d4-0000-4000-8000-0000000000ff';

    it('identificado como outra pessoa: reseta antes do identify, que sai com o novo id', () => {
      vi.mocked(analyticsClient.isIdentified).mockReturnValueOnce(true);
      vi.mocked(analyticsClient.getDistinctId).mockReturnValueOnce(OTHER_ID);

      identifyAnalyticsUser(MARIA);

      expect(analyticsClient.reset).toHaveBeenCalledTimes(1);
      expect(analyticsClient.identify).toHaveBeenCalledTimes(1);
      expect(analyticsClient.identify).toHaveBeenCalledWith(
        MARIA.id,
        expect.any(Object)
      );
      const [resetOrder] = vi.mocked(analyticsClient.reset).mock
        .invocationCallOrder;
      const [identifyOrder] = vi.mocked(analyticsClient.identify).mock
        .invocationCallOrder;
      expect(resetOrder).toBeLessThan(identifyOrder ?? 0);
      expect(analyticsClient.capture).not.toHaveBeenCalled();
    });

    it('identificado como a mesma pessoa: não reseta', () => {
      vi.mocked(analyticsClient.isIdentified).mockReturnValueOnce(true);
      vi.mocked(analyticsClient.getDistinctId).mockReturnValueOnce(MARIA.id);

      identifyAnalyticsUser(MARIA);

      expect(analyticsClient.reset).not.toHaveBeenCalled();
      expect(analyticsClient.identify).toHaveBeenCalledWith(
        MARIA.id,
        expect.any(Object)
      );
    });

    it('anônimo: não reseta (o $identify sai com o $anon_distinct_id)', () => {
      vi.mocked(analyticsClient.isIdentified).mockReturnValueOnce(false);
      vi.mocked(analyticsClient.getDistinctId).mockReturnValueOnce('anon-id');

      identifyAnalyticsUser(MARIA);

      expect(analyticsClient.reset).not.toHaveBeenCalled();
      expect(analyticsClient.identify).toHaveBeenCalledWith(
        MARIA.id,
        expect.any(Object)
      );
    });
  });

  it.each([
    ['ausente', undefined],
    ['vazio', ''],
  ])(
    'companyId %s: identify e register sem company_id, e tira o registrado',
    (_, companyId) => {
      identifyAnalyticsUser({ ...MARIA, companyId });

      expect(analyticsClient.identify).toHaveBeenCalledWith(MARIA.id, {
        is_internal: false,
      });
      expect(analyticsClient.register).toHaveBeenCalledWith({
        is_internal: false,
      });
      expect(analyticsClient.unregister).toHaveBeenCalledWith('company_id');
    }
  );

  it.each([
    ['ana@adasoftwarehouse.com', true],
    ['Ana@AdaSoftwareHouse.COM', true],
    ['ana@adasoftwarehouse.com.br', false],
    ['ana@example.com', false],
  ])('e-mail %s: is_internal %s', (email, isInternal) => {
    identifyAnalyticsUser({ ...MARIA, email, companyId: undefined });

    expect(analyticsClient.identify).toHaveBeenCalledWith(MARIA.id, {
      is_internal: isInternal,
    });
  });
});

describe('resetAnalyticsUser', () => {
  // O `reset()` do SDK limpa as super properties (`persistence.clear()`): as
  // globais do init voltam logo depois, e só elas (sem is_internal/company_id).
  it('reseta e registra de novo as globais do init, nessa ordem', () => {
    resetAnalyticsUser();

    expect(analyticsClient.reset).toHaveBeenCalledTimes(1);
    expect(analyticsClient.register).toHaveBeenCalledWith(
      MOCK_GLOBAL_PROPERTIES
    );
    const [resetOrder] = vi.mocked(analyticsClient.reset).mock
      .invocationCallOrder;
    const [registerOrder] = vi.mocked(analyticsClient.register).mock
      .invocationCallOrder;
    expect(resetOrder).toBeLessThan(registerOrder ?? 0);
  });

  it('com o SDK identificado (sessão anterior expirada), reseta', () => {
    vi.mocked(analyticsClient.isIdentified).mockReturnValueOnce(true);

    resetAnalyticsUser();

    expect(analyticsClient.reset).toHaveBeenCalledTimes(1);
  });

  it('com o SDK já anônimo, não reseta nem registra (id anônimo preservado)', () => {
    vi.mocked(analyticsClient.isIdentified).mockReturnValueOnce(false);

    resetAnalyticsUser();

    expect(analyticsClient.reset).not.toHaveBeenCalled();
    expect(analyticsClient.register).not.toHaveBeenCalled();
  });
});

describe('captureUserEvent', () => {
  it('captura com as globais, is_internal e company_id', () => {
    captureUserEvent('user_signed_in', MARIA);

    expect(captureAnalyticsEvent).toHaveBeenCalledWith('user_signed_in', {
      ...MOCK_GLOBAL_PROPERTIES,
      is_internal: false,
      company_id: MARIA.companyId,
    });
  });

  it('sem app_environment no env, entrega vazio ao wrapper (que o omite)', () => {
    const { app_environment: _, ...withoutEnvironment } =
      MOCK_GLOBAL_PROPERTIES;
    vi.mocked(buildGlobalProperties).mockReturnValueOnce(withoutEnvironment);

    captureUserEvent('user_signed_out', { ...MARIA, companyId: undefined });

    expect(captureAnalyticsEvent).toHaveBeenCalledWith('user_signed_out', {
      ...withoutEnvironment,
      app_environment: '',
      is_internal: false,
    });
  });
});
