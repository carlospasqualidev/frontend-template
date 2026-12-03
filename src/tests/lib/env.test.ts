import { afterEach, describe, expect, it, vi } from 'vitest';

async function loadEnv() {
  vi.resetModules();
  const { env } = await import('@/lib/env');
  return env;
}

describe('env — VITE_BUSINESS_TIME_ZONE', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('vazio vira o padrão America/Sao_Paulo', async () => {
    vi.stubEnv('VITE_BUSINESS_TIME_ZONE', '');

    expect((await loadEnv()).VITE_BUSINESS_TIME_ZONE).toBe('America/Sao_Paulo');
  });

  it('ausente vira o padrão America/Sao_Paulo', async () => {
    vi.stubEnv('VITE_BUSINESS_TIME_ZONE', undefined);

    expect((await loadEnv()).VITE_BUSINESS_TIME_ZONE).toBe('America/Sao_Paulo');
  });

  it('aceita outro fuso IANA', async () => {
    vi.stubEnv('VITE_BUSINESS_TIME_ZONE', 'Asia/Tokyo');

    expect((await loadEnv()).VITE_BUSINESS_TIME_ZONE).toBe('Asia/Tokyo');
  });

  it('fuso inválido derruba o boot', async () => {
    vi.stubEnv('VITE_BUSINESS_TIME_ZONE', 'Marte/Olympus');
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(loadEnv()).rejects.toThrow('Variáveis de ambiente inválidas');
  });
});

describe('env — VITE_POSTHOG_API_KEY e VITE_POSTHOG_HOST', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('vazias viram undefined', async () => {
    vi.stubEnv('VITE_POSTHOG_API_KEY', '');
    vi.stubEnv('VITE_POSTHOG_HOST', '');

    const env = await loadEnv();

    expect(env.VITE_POSTHOG_API_KEY).toBeUndefined();
    expect(env.VITE_POSTHOG_HOST).toBeUndefined();
  });

  it('aceita chave e host definidos', async () => {
    vi.stubEnv('VITE_POSTHOG_API_KEY', 'phc_chave_ficticia');
    vi.stubEnv('VITE_POSTHOG_HOST', 'https://eu.i.posthog.com');

    const env = await loadEnv();

    expect(env.VITE_POSTHOG_API_KEY).toBe('phc_chave_ficticia');
    expect(env.VITE_POSTHOG_HOST).toBe('https://eu.i.posthog.com');
  });

  it('host que não é URL derruba o boot', async () => {
    vi.stubEnv('VITE_POSTHOG_HOST', 'eu.i.posthog');
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(loadEnv()).rejects.toThrow('Variáveis de ambiente inválidas');
  });
});
