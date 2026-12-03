import { afterEach, describe, expect, it, vi } from 'vitest';

// O SDK mockado; o `@/lib/posthog` é o real, para o reporte passar pelo mesmo
// `analyticsClient` (inerte ou ativo) que o app usa.
const posthogMock = vi.hoisted(() => ({
  init: vi.fn(),
  captureException: vi.fn(),
}));

vi.mock('posthog-js', () => ({ default: posthogMock }));

const FAKE_PERSONAL_DATA = 'Fulano Ficticio fulano.ficticio@exemplo.com';

async function loadReportError(options: {
  active: boolean;
}): Promise<(error: unknown) => void> {
  if (options.active) {
    vi.stubEnv('PROD', true);
    vi.stubEnv('VITE_POSTHOG_API_KEY', 'phc_chave_ficticia');
    vi.stubEnv('VITE_POSTHOG_HOST', 'https://eu.i.posthog.com');
  }
  vi.resetModules();
  const { initAnalytics } = await import('@/lib/posthog');
  initAnalytics();
  const { reportError } = await import('@/lib/errorReporting');
  return reportError;
}

function capturedError(): unknown {
  expect(posthogMock.captureException).toHaveBeenCalledTimes(1);
  return posthogMock.captureException.mock.calls[0]?.[0];
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('reportError — analytics inerte', () => {
  it('sem chave, não lança e nada sai', async () => {
    const reportError = await loadReportError({ active: false });

    expect(() => reportError(new Error('falha'))).not.toThrow();
    expect(posthogMock.init).not.toHaveBeenCalled();
    expect(posthogMock.captureException).not.toHaveBeenCalled();
  });

  it('fora do build de produção, com chave e host, não lança e nada sai', async () => {
    vi.stubEnv('VITE_POSTHOG_API_KEY', 'phc_chave_ficticia');
    vi.stubEnv('VITE_POSTHOG_HOST', 'https://eu.i.posthog.com');
    vi.stubEnv('PROD', false);
    const reportError = await loadReportError({ active: false });

    expect(() => reportError(new Error('falha'))).not.toThrow();
    expect(posthogMock.captureException).not.toHaveBeenCalled();
  });
});

describe('reportError — analytics ativo', () => {
  it('repassa o próprio Error ao captureException, uma vez', async () => {
    const reportError = await loadReportError({ active: true });
    const error = new Error('falha');

    reportError(error);

    expect(capturedError()).toBe(error);
  });

  it.each([
    ['string', FAKE_PERSONAL_DATA],
    [
      'objeto',
      { name: 'Fulano Ficticio', email: 'fulano.ficticio@exemplo.com' },
    ],
    ['undefined', undefined],
  ])(
    'valor lançado que não é Error (%s) vira um Error genérico, sem mensagem',
    async (_kind, thrown) => {
      const reportError = await loadReportError({ active: true });

      reportError(thrown);

      const sent = capturedError();
      expect(sent).toBeInstanceOf(Error);
      expect(sent).toMatchObject({ name: 'Error', message: '' });
      expect(String(sent)).not.toContain('Fulano');
      expect(Object.keys(sent as Error)).toEqual([]);
    }
  );

  it('falha do SDK não lança: vira um aviso no console, sem o erro', async () => {
    const reportError = await loadReportError({ active: true });
    const warn = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    posthogMock.captureException.mockImplementation(() => {
      throw new Error('SDK fora do ar');
    });
    const error = new Error(FAKE_PERSONAL_DATA);

    expect(() => reportError(error)).not.toThrow();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      'Não foi possível reportar o erro ao analytics.'
    );
  });
});
