import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import {
  expectCleanTraffic,
  ONE_FLUSH_WINDOW_MS,
  POSTHOG_E2E_BASE_URL,
  POSTHOG_E2E_ENVIRONMENT,
  POSTHOG_E2E_PROJECT_NAME,
  recordPosthog,
} from './helpers/posthog';

/**
 * PostHog no build de produção: o SDK inicia com a chave fictícia, cada
 * `$pageview` sai com as quatro globais e a URL sem query, nenhum corpo leva
 * chave proibida nem o e-mail digitado, e nenhuma requisição sai para a rede
 * real (o host do PostHog e a API são interceptados; o resto é recusado).
 */

const appOrigin = new URL(POSTHOG_E2E_BASE_URL).origin;

const appVersion: unknown = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
).version;

const TYPED_EMAIL = 'pessoa.ficticia@exemplo.com';

test('abrir /login e ir a /signup gera dois $pageview com as globais, sem rede real', async ({
  page,
  context,
}, testInfo) => {
  const recorder = await recordPosthog(context);

  await page.goto('/login');
  await expect(
    page.getByRole('heading', { name: 'Bem-vindo de volta' })
  ).toBeVisible();
  await page.getByLabel('E-mail').fill(TYPED_EMAIL);
  await page.getByRole('link', { name: 'Criar conta' }).click();
  await expect(page).toHaveURL(/\/signup$/);

  await expect
    .poll(() => recorder.uniqueEvents('$pageview').length, { timeout: 15_000 })
    .toBeGreaterThanOrEqual(2);
  await page.waitForTimeout(ONE_FLUSH_WINDOW_MS);
  await recorder.attachBodies(testInfo);

  const pageviews = recorder.uniqueEvents('$pageview');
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

  expectCleanTraffic(recorder);
  expect(recorder.bodies.filter((body) => body.includes(TYPED_EMAIL))).toEqual(
    []
  );
});
