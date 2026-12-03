import type { CaptureResult, PostHogConfig } from 'posthog-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import packageJson from '../../../package.json';

const posthogMock = vi.hoisted(() => ({
  init: vi.fn(),
  register: vi.fn(),
  unregister: vi.fn(),
  identify: vi.fn(),
  reset: vi.fn(),
  capture: vi.fn(),
  captureException: vi.fn(),
}));

vi.mock('posthog-js', () => ({ default: posthogMock }));

const API_KEY = 'phc_chave_ficticia';
const API_HOST = 'https://eu.i.posthog.com';

async function loadPosthog() {
  vi.resetModules();
  return import('@/lib/posthog');
}

function stubActiveEnv(): void {
  vi.stubEnv('PROD', true);
  vi.stubEnv('VITE_POSTHOG_API_KEY', API_KEY);
  vi.stubEnv('VITE_POSTHOG_HOST', API_HOST);
}

function callEveryClientMethod(
  client: Awaited<ReturnType<typeof loadPosthog>>['analyticsClient']
): void {
  client.identify('user-1');
  client.reset();
  client.capture('user_signed_in');
  client.captureException(new Error('falha'));
  client.register({ is_internal: false });
  client.unregister('company_id');
}

function expectNoSdkCall(): void {
  expect(posthogMock.init).not.toHaveBeenCalled();
  expect(posthogMock.register).not.toHaveBeenCalled();
  expect(posthogMock.unregister).not.toHaveBeenCalled();
  expect(posthogMock.identify).not.toHaveBeenCalled();
  expect(posthogMock.reset).not.toHaveBeenCalled();
  expect(posthogMock.capture).not.toHaveBeenCalled();
  expect(posthogMock.captureException).not.toHaveBeenCalled();
}

function captureResult(overrides: Partial<CaptureResult> = {}): CaptureResult {
  return {
    uuid: 'uuid-1',
    event: '$pageview',
    properties: {},
    ...overrides,
  };
}

beforeEach(() => {
  posthogMock.init.mockImplementation(
    (_token: string, config: Partial<PostHogConfig>) => {
      config.loaded?.(posthogMock as never);
    }
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('initAnalytics — inerte', () => {
  it('sem chave não inicia e os métodos não fazem nada', async () => {
    vi.stubEnv('PROD', true);
    vi.stubEnv('VITE_POSTHOG_API_KEY', undefined);
    vi.stubEnv('VITE_POSTHOG_HOST', API_HOST);
    const { initAnalytics, analyticsClient } = await loadPosthog();

    initAnalytics();
    callEveryClientMethod(analyticsClient);

    expectNoSdkCall();
  });

  it('com chave vazia não inicia', async () => {
    vi.stubEnv('PROD', true);
    vi.stubEnv('VITE_POSTHOG_API_KEY', '');
    vi.stubEnv('VITE_POSTHOG_HOST', API_HOST);
    const { initAnalytics, analyticsClient } = await loadPosthog();

    initAnalytics();
    callEveryClientMethod(analyticsClient);

    expectNoSdkCall();
  });

  it('fora do build de produção não inicia', async () => {
    stubActiveEnv();
    vi.stubEnv('PROD', false);
    const { initAnalytics, analyticsClient } = await loadPosthog();

    initAnalytics();
    callEveryClientMethod(analyticsClient);

    expectNoSdkCall();
  });

  it('com chave e sem host não inicia (sem cair no host padrão do SDK)', async () => {
    stubActiveEnv();
    vi.stubEnv('VITE_POSTHOG_HOST', '');
    const { initAnalytics, analyticsClient } = await loadPosthog();

    initAnalytics();
    callEveryClientMethod(analyticsClient);

    expectNoSdkCall();
  });
});

describe('initAnalytics — ativo', () => {
  it('chama init uma vez, com a configuração exata', async () => {
    stubActiveEnv();
    const { initAnalytics, sanitizeUrls } = await loadPosthog();

    initAnalytics();
    initAnalytics();

    expect(posthogMock.init).toHaveBeenCalledTimes(1);
    expect(posthogMock.init).toHaveBeenCalledWith(API_KEY, {
      api_host: API_HOST,
      capture_pageview: 'history_change',
      capture_exceptions: true,
      person_profiles: 'identified_only',
      disable_session_recording: true,
      mask_all_text: true,
      mask_all_element_attributes: true,
      // `token` fica de fora: é a chave do projeto que o SDK grava no evento.
      property_denylist: ['password', 'authorization', 'cpf', 'cnpj', 'email'],
      before_send: sanitizeUrls,
      loaded: expect.any(Function),
    });
  });

  it('registra as quatro globais da plataforma web', async () => {
    stubActiveEnv();
    vi.stubEnv('VITE_PROJECT_ENVIRONMENT', 'Production');
    vi.stubEnv('VITE_PROJECT_NAME', 'Portal');
    const { initAnalytics } = await loadPosthog();

    initAnalytics();

    expect(posthogMock.register).toHaveBeenCalledTimes(1);
    expect(posthogMock.register).toHaveBeenCalledWith({
      app_environment: 'Production',
      app_platform: 'web',
      app_name: 'Portal',
      app_version: packageJson.version,
    });
  });

  it.each([
    ['ausente', undefined],
    ['vazio', ''],
  ])('omite app_environment quando a variável está %s', async (_, value) => {
    stubActiveEnv();
    vi.stubEnv('VITE_PROJECT_ENVIRONMENT', value);
    const { initAnalytics } = await loadPosthog();

    initAnalytics();

    const [registered] = posthogMock.register.mock.calls.at(0) ?? [];
    expect(registered).not.toHaveProperty('app_environment');
    expect(registered).toEqual({
      app_platform: 'web',
      app_name: 'Frontend',
      app_version: packageJson.version,
    });
  });

  it('depois do init, a instância repassa ao SDK', async () => {
    stubActiveEnv();
    const { initAnalytics, analyticsClient } = await loadPosthog();
    const error = new Error('falha');

    initAnalytics();
    analyticsClient.identify('user-1');
    analyticsClient.reset();
    analyticsClient.capture('user_signed_in', { app_name: 'Frontend' });
    analyticsClient.captureException(error);
    analyticsClient.register({ is_internal: true });
    analyticsClient.unregister('company_id');

    expect(posthogMock.identify).toHaveBeenCalledWith('user-1');
    expect(posthogMock.reset).toHaveBeenCalledWith();
    expect(posthogMock.capture).toHaveBeenCalledWith('user_signed_in', {
      app_name: 'Frontend',
    });
    expect(posthogMock.captureException).toHaveBeenCalledWith(error);
    expect(posthogMock.register).toHaveBeenLastCalledWith({
      is_internal: true,
    });
    expect(posthogMock.unregister).toHaveBeenCalledWith('company_id');
  });
});

describe('buildGlobalProperties', () => {
  it('devolve as mesmas globais que o init registra', async () => {
    stubActiveEnv();
    vi.stubEnv('VITE_PROJECT_ENVIRONMENT', 'Production');
    const { initAnalytics, buildGlobalProperties } = await loadPosthog();

    initAnalytics();

    expect(posthogMock.register).toHaveBeenCalledWith(buildGlobalProperties());
  });
});

describe('captureAnalyticsEvent', () => {
  const globals = {
    app_environment: 'Production',
    app_platform: 'web',
    app_name: 'Frontend',
    app_version: '1.0.0',
    is_internal: false,
  } as const;

  it('captura o evento do vocabulário com as propriedades', async () => {
    stubActiveEnv();
    const { initAnalytics, captureAnalyticsEvent } = await loadPosthog();

    initAnalytics();
    captureAnalyticsEvent('user_signed_in', globals);

    expect(posthogMock.capture).toHaveBeenCalledWith('user_signed_in', globals);
  });

  it('omite app_environment e company_id vazios', async () => {
    stubActiveEnv();
    const { initAnalytics, captureAnalyticsEvent } = await loadPosthog();

    initAnalytics();
    captureAnalyticsEvent('user_signed_out', {
      ...globals,
      app_environment: '',
      company_id: '',
    });

    const [, captured] = posthogMock.capture.mock.calls.at(0) ?? [];
    expect(captured).not.toHaveProperty('app_environment');
    expect(captured).not.toHaveProperty('company_id');
    expect(captured).toEqual({
      app_platform: 'web',
      app_name: 'Frontend',
      app_version: '1.0.0',
      is_internal: false,
    });
  });

  it('repassa company_id preenchido', async () => {
    stubActiveEnv();
    const { initAnalytics, captureAnalyticsEvent } = await loadPosthog();

    initAnalytics();
    captureAnalyticsEvent('user_signed_in', { ...globals, company_id: 'c-1' });

    expect(posthogMock.capture).toHaveBeenCalledWith('user_signed_in', {
      ...globals,
      company_id: 'c-1',
    });
  });

  it('inerte, não captura', async () => {
    const { captureAnalyticsEvent } = await loadPosthog();

    captureAnalyticsEvent('user_signed_out', globals);

    expect(posthogMock.capture).not.toHaveBeenCalled();
  });

  it('recusa no tipo evento fora da lista, evento do PostHog e chave proibida', async () => {
    const { captureAnalyticsEvent } = await loadPosthog();

    // @ts-expect-error evento fora do vocabulário
    captureAnalyticsEvent('nome_fora_da_lista', globals);
    // @ts-expect-error evento reservado ao PostHog
    captureAnalyticsEvent('$pageview', globals);
    // @ts-expect-error chave proibida (dado pessoal)
    captureAnalyticsEvent('user_signed_in', { ...globals, email: 'a@b.c' });

    expect(posthogMock.capture).not.toHaveBeenCalled();
  });
});

describe('sanitizeUrls', () => {
  const urlWithPersonalData =
    'https://app.exemplo.com/users?filters=%7B%22email%22%3A%22ana%40exemplo.com%22%7D#linha';

  it('reduz $current_url e $referrer a origem e caminho', async () => {
    const { sanitizeUrls } = await loadPosthog();

    const result = sanitizeUrls(
      captureResult({
        properties: {
          $current_url: urlWithPersonalData,
          $referrer: 'https://busca.exemplo.com/q?termo=cpf#topo',
          $session_entry_url: urlWithPersonalData,
          $session_entry_referrer: urlWithPersonalData,
          $pathname: '/users',
        },
      })
    );

    expect(result?.properties).toEqual({
      $current_url: 'https://app.exemplo.com/users',
      $referrer: 'https://busca.exemplo.com/q',
      $session_entry_url: 'https://app.exemplo.com/users',
      $session_entry_referrer: 'https://app.exemplo.com/users',
      $pathname: '/users',
    });
  });

  it('reduz as $initial_* em properties, $set e $set_once', async () => {
    const { sanitizeUrls } = await loadPosthog();

    const result = sanitizeUrls(
      captureResult({
        properties: { $initial_current_url: urlWithPersonalData },
        $set: { $current_url: urlWithPersonalData },
        $set_once: {
          $initial_current_url: urlWithPersonalData,
          $initial_referrer: urlWithPersonalData,
        },
      })
    );

    expect(result?.properties).toEqual({
      $initial_current_url: 'https://app.exemplo.com/users',
    });
    expect(result?.$set).toEqual({
      $current_url: 'https://app.exemplo.com/users',
    });
    expect(result?.$set_once).toEqual({
      $initial_current_url: 'https://app.exemplo.com/users',
      $initial_referrer: 'https://app.exemplo.com/users',
    });
  });

  it('valor que não é URL passa intacto, sem lançar', async () => {
    const { sanitizeUrls } = await loadPosthog();

    const result = sanitizeUrls(
      captureResult({
        properties: { $referrer: '$direct', $current_url: 'não é url?x=1' },
      })
    );

    expect(result?.properties).toEqual({
      $referrer: '$direct',
      $current_url: 'não é url?x=1',
    });
  });

  it('evento sem essas chaves passa intacto', async () => {
    const { sanitizeUrls } = await loadPosthog();
    const event = captureResult({
      event: 'user_signed_in',
      properties: { app_name: 'Frontend', search: '?q=1' },
    });

    const result = sanitizeUrls(event);

    expect(result).toEqual(event);
    expect(result).not.toHaveProperty('$set');
    expect(result).not.toHaveProperty('$set_once');
  });

  it('evento descartado (null) continua descartado', async () => {
    const { sanitizeUrls } = await loadPosthog();

    expect(sanitizeUrls(null)).toBeNull();
  });
});
