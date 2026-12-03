import { readFileSync } from 'node:fs';

import { expect, test, type Route } from '@playwright/test';

import { FORBIDDEN_PROPERTY_KEYS } from '../../src/lib/analytics';

import {
  collectKeys,
  decodeBody,
  extractEvents,
  POSTHOG_E2E_API_URL,
  POSTHOG_E2E_BASE_URL,
  POSTHOG_E2E_ENVIRONMENT,
  POSTHOG_E2E_HOST,
  POSTHOG_E2E_KEY,
  POSTHOG_E2E_PROJECT_NAME,
  type SentEvent,
} from './helpers/posthog';

/**
 * PostHog no build de produção: o SDK inicia com a chave fictícia, cada
 * `$pageview` sai com as quatro globais e a URL sem query, nenhum corpo leva
 * chave proibida nem o e-mail digitado, e nenhuma requisição sai para a rede
 * real (o host do PostHog e a API são interceptados; o resto é recusado).
 */

const appOrigin = new URL(POSTHOG_E2E_BASE_URL).origin;
const posthogOrigin = new URL(POSTHOG_E2E_HOST).origin;
const apiOrigin = new URL(POSTHOG_E2E_API_URL).origin;

const appVersion: unknown = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
).version;

const TYPED_EMAIL = 'pessoa.ficticia@exemplo.com';

// O SDK e o axios chamam outra origem: sem estes cabeçalhos o navegador
// descarta a resposta e o SDK reenviaria o lote.
const corsHeaders = {
  'access-control-allow-origin': appOrigin,
  'access-control-allow-credentials': 'true',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

// O `flush` do SDK sai a cada 3 s: esperar uma janela a mais prova que não
// chega um terceiro `$pageview` atrasado.
const ONE_FLUSH_WINDOW_MS = 4_000;

test('abrir /login e ir a /signup gera dois $pageview com as globais, sem rede real', async ({
  page,
  context,
}, testInfo) => {
  const events: SentEvent[] = [];
  const bodies: string[] = [];
  const eventBodies: string[] = [];
  const undecodedBodies: string[] = [];
  const unexpectedRequests: string[] = [];

  // O SDK descarta evento de navegador automatizado (`navigator.webdriver` e a
  // marca `HeadlessChrome` em `userAgentData`) como tráfego de robô. Só o
  // navegador do teste se passa por pessoa; a configuração do app fica a de
  // produção.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
    Object.defineProperty(navigator, 'userAgentData', { get: () => undefined });
  });

  async function answerPosthog(route: Route): Promise<void> {
    const request = route.request();
    const { pathname } = new URL(request.url());

    if (request.method() === 'POST') {
      const body = decodeBody(request);
      bodies.push(body);
      try {
        const sentEvents = extractEvents(body);
        if (sentEvents.length > 0) eventBodies.push(body);
        events.push(...sentEvents);
      } catch {
        undecodedBodies.push(body.slice(0, 200));
      }
      return route.fulfill({ headers: corsHeaders, json: { status: 1 } });
    }

    if (pathname.endsWith('.js')) {
      return route.fulfill({
        headers: corsHeaders,
        contentType: 'application/javascript',
        body: '',
      });
    }

    return route.fulfill({ headers: corsHeaders, json: {} });
  }

  await context.route('**/*', async (route) => {
    const request = route.request();
    const { origin } = new URL(request.url());

    if (origin === appOrigin) return route.continue();

    if (request.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: corsHeaders });
    }

    // Sem sessão: a tela de login abre sem toast de erro.
    if (origin === apiOrigin) {
      return route.fulfill({
        status: 401,
        headers: corsHeaders,
        json: { message: 'Sessão não encontrada.' },
      });
    }

    if (origin === posthogOrigin) return answerPosthog(route);

    unexpectedRequests.push(request.url());
    return route.abort();
  });

  // Um reenvio do mesmo lote traz o mesmo `uuid`: conta o evento uma vez.
  const uniquePageviews = (): SentEvent[] => {
    const byUuid = new Map<unknown, SentEvent>();
    for (const sent of events) {
      if (sent.event === '$pageview') byUuid.set(sent.uuid ?? sent, sent);
    }
    return [...byUuid.values()];
  };

  await page.goto('/login');
  await expect(
    page.getByRole('heading', { name: 'Bem-vindo de volta' })
  ).toBeVisible();
  await page.getByLabel('E-mail').fill(TYPED_EMAIL);
  await page.getByRole('link', { name: 'Criar conta' }).click();
  await expect(page).toHaveURL(/\/signup$/);

  await expect
    .poll(() => uniquePageviews().length, { timeout: 15_000 })
    .toBeGreaterThanOrEqual(2);
  await page.waitForTimeout(ONE_FLUSH_WINDOW_MS);
  await testInfo.attach('posthog-bodies.json', {
    body: JSON.stringify(
      bodies.map((body) => JSON.parse(body)),
      null,
      2
    ),
    contentType: 'application/json',
  });

  const pageviews = uniquePageviews();
  expect(pageviews).toHaveLength(2);
  expect(pageviews.map((sent) => sent.properties.$current_url)).toEqual([
    `${appOrigin}/login`,
    `${appOrigin}/signup`,
  ]);

  for (const pageview of pageviews) {
    expect(pageview.properties).toMatchObject({
      app_environment: POSTHOG_E2E_ENVIRONMENT,
      app_platform: 'web',
      app_name: POSTHOG_E2E_PROJECT_NAME,
      app_version: appVersion,
    });
  }

  // `token` fica fora da checagem: é a chave pública do projeto, que o SDK
  // grava no evento e no `/flags`, e sem ela o ingest recusa o lote.
  const forbiddenKeys = new Set<string>(
    FORBIDDEN_PROPERTY_KEYS.filter((key) => key !== 'token')
  );
  const sentForbiddenKeys = eventBodies
    .flatMap((body) => collectKeys(JSON.parse(body)))
    .filter((key) => forbiddenKeys.has(key));
  expect(eventBodies.length).toBeGreaterThan(0);
  expect(sentForbiddenKeys).toEqual([]);
  expect(
    eventBodies.map(
      (body) => (JSON.parse(body) as { api_key?: unknown }).api_key
    )
  ).toEqual(eventBodies.map(() => POSTHOG_E2E_KEY));
  expect(bodies.filter((body) => body.includes(TYPED_EMAIL))).toEqual([]);
  expect(undecodedBodies).toEqual([]);
  expect(unexpectedRequests).toEqual([]);
});
