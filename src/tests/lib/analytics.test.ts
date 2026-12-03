import { describe, expect, expectTypeOf, it } from 'vitest';

import {
  ANALYTICS_EVENTS,
  ANALYTICS_PLATFORMS,
  FORBIDDEN_PROPERTY_KEYS,
  type AnalyticsCapture,
  type AnalyticsEventName,
  type AnalyticsEventProperties,
  type AnalyticsGlobalProperties,
} from '@/lib/analytics';

// Valores fixados pelo card ADA-1.1, idênticos em server-template e app-template.
describe('ANALYTICS_EVENTS', () => {
  it('tem exatamente os quatro eventos compartilhados', () => {
    expect(ANALYTICS_EVENTS).toStrictEqual({
      USER_SIGNED_IN: 'user_signed_in',
      USER_SIGNED_OUT: 'user_signed_out',
      USER_REGISTERED: 'user_registered',
      JOB_EXECUTED: 'job_executed',
    });
  });

  it('usa snake_case sem prefixo $ e não redefine eventos nativos', () => {
    const names = Object.values(ANALYTICS_EVENTS);

    // Equivale a /^[a-z]+(_[a-z]+)+$/ sem o quantificador aninhado que o
    // security/detect-unsafe-regex acusa.
    for (const name of names) {
      const words = name.split('_');
      expect(words.length).toBeGreaterThan(1);
      for (const word of words) {
        expect(word).toMatch(/^[a-z]+$/);
      }
    }
    expect(names).not.toContain('$pageview');
    expect(names).not.toContain('$screen');
    expect(names).not.toContain('$exception');
  });

  it('deriva AnalyticsEventName dos valores da lista', () => {
    expectTypeOf<AnalyticsEventName>().toEqualTypeOf<
      'user_signed_in' | 'user_signed_out' | 'user_registered' | 'job_executed'
    >();
  });
});

describe('AnalyticsCapture', () => {
  const globals: AnalyticsGlobalProperties = {
    app_environment: 'development',
    app_platform: 'web',
    app_name: 'frontend',
    app_version: '0.0.1',
    is_internal: false,
  };

  function createCaptureStub(): {
    capture: AnalyticsCapture;
    captured: AnalyticsEventName[];
  } {
    const captured: AnalyticsEventName[] = [];
    const capture: AnalyticsCapture = (event) => {
      captured.push(event);
    };
    return { capture, captured };
  }

  it('aceita só evento da lista', () => {
    const { capture, captured } = createCaptureStub();

    capture(ANALYTICS_EVENTS.USER_SIGNED_IN, globals);
    // @ts-expect-error evento fora da lista não compila
    capture('nome_fora_da_lista', globals);
    // @ts-expect-error evento nativo com $ não entra pela captura tipada
    capture('$pageview', globals);

    expect(captured).toHaveLength(3);
  });

  it('aceita só as propriedades globais e recusa as chaves proibidas', () => {
    const { capture } = createCaptureStub();
    const leakedEmail = { email: 'maria@example.com' };
    const leakedSecret = { password: 'secret' };

    // @ts-expect-error propriedade fora das globais não compila
    capture(ANALYTICS_EVENTS.USER_SIGNED_IN, { ...globals, method: 'form' });
    // @ts-expect-error email por spread escapa da checagem de excesso, não do tipo
    capture(ANALYTICS_EVENTS.USER_SIGNED_IN, { ...globals, ...leakedEmail });
    // @ts-expect-error password por spread também é recusado
    capture(ANALYTICS_EVENTS.USER_SIGNED_OUT, { ...globals, ...leakedSecret });

    expectTypeOf<AnalyticsEventProperties[AnalyticsEventName]>()
      .toHaveProperty('email')
      .toEqualTypeOf<undefined>();
  });
});

describe('AnalyticsGlobalProperties', () => {
  it('tem exatamente as seis chaves globais', () => {
    expectTypeOf<keyof AnalyticsGlobalProperties>().toEqualTypeOf<
      | 'app_environment'
      | 'app_platform'
      | 'app_name'
      | 'app_version'
      | 'company_id'
      | 'is_internal'
    >();
  });

  it('deixa company_id opcional e restringe app_platform', () => {
    const withoutCompany: AnalyticsGlobalProperties = {
      app_environment: 'development',
      app_platform: 'web',
      app_name: 'frontend',
      app_version: '0.0.1',
      is_internal: false,
    };

    expect(withoutCompany).not.toHaveProperty('company_id');
    expectTypeOf<AnalyticsGlobalProperties['app_platform']>().toEqualTypeOf<
      'server' | 'web' | 'mobile'
    >();
    expect(ANALYTICS_PLATFORMS).toStrictEqual(['server', 'web', 'mobile']);
  });
});

describe('FORBIDDEN_PROPERTY_KEYS', () => {
  it('lista as seis chaves proibidas, nesta ordem e sem name', () => {
    expect(FORBIDDEN_PROPERTY_KEYS).toStrictEqual([
      'password',
      'token',
      'authorization',
      'cpf',
      'cnpj',
      'email',
    ]);
    expect(FORBIDDEN_PROPERTY_KEYS).not.toContain('name');
  });
});
