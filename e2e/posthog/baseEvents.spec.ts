import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import {
  expectCleanTraffic,
  ONE_FLUSH_WINDOW_MS,
  POSTHOG_E2E_BASE_URL,
  POSTHOG_E2E_ENVIRONMENT,
  POSTHOG_E2E_PROJECT_NAME,
  recordPosthog,
  writeObservation,
  type ApiHandler,
  type PosthogRecorder,
} from './helpers/posthog';
import { createSessionApi, E2E_SESSION_USER } from './helpers/sessionApi';

/**
 * Eventos base no build de produção: login, cadastro e sair emitem um evento
 * cada, com as globais; o front só envia esses três nomes sem `$`; e o
 * autocapture não leva o que se digita em login e cadastro.
 */

const appOrigin = new URL(POSTHOG_E2E_BASE_URL).origin;

const appVersion: unknown = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
).version;

const BASE_EVENT_NAMES = [
  'user_registered',
  'user_signed_in',
  'user_signed_out',
];

// Valores fictícios únicos: se aparecerem em qualquer corpo, vazaram.
const TYPED_NAME = 'Nome Digitado Unico 5521';
const TYPED_EMAIL = 'digitado.unico.5521@exemplo.com';
const TYPED_PASSWORD = 'Senha-Digitada-8841';

function eventNames(recorder: PosthogRecorder): string[] {
  return [...new Set(recorder.uniqueEvents().map((sent) => sent.event))].sort();
}

test('login, sair e cadastro com sucesso emitem um evento cada, só com os nomes do vocabulário', async ({
  page,
  context,
}, testInfo) => {
  const api = createSessionApi({ signedIn: false });
  const recorder = await recordPosthog(context, api.handler);

  await page.goto('/login');
  await page.getByLabel('E-mail').fill(E2E_SESSION_USER.email);
  await page.getByLabel('Senha').fill(TYPED_PASSWORD);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).toHaveURL(`${appOrigin}/`);

  await page
    .locator('[data-sidebar="sidebar"]')
    .getByRole('button', { name: E2E_SESSION_USER.name })
    .click();
  await page.getByRole('menuitem', { name: 'Sair' }).click();
  await expect(page).toHaveURL(/\/login$/);

  await page.getByRole('link', { name: 'Criar conta' }).click();
  await page.getByLabel('Nome').fill(TYPED_NAME);
  await page.getByLabel('E-mail').fill(E2E_SESSION_USER.email);
  await page.getByLabel('Senha', { exact: true }).fill(TYPED_PASSWORD);
  await page.getByLabel('Confirmar senha').fill(TYPED_PASSWORD);
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await expect(page).toHaveURL(`${appOrigin}/`);

  await expect
    .poll(
      () =>
        BASE_EVENT_NAMES.every(
          (name) => recorder.uniqueEvents(name).length >= 1
        ),
      { timeout: 15_000 }
    )
    .toBe(true);
  await page.waitForTimeout(ONE_FLUSH_WINDOW_MS);
  await recorder.attachBodies(testInfo);

  for (const name of BASE_EVENT_NAMES) {
    const sent = recorder.uniqueEvents(name);
    expect(sent, name).toHaveLength(1);
    expect(sent[0]?.properties, name).toMatchObject({
      app_environment: POSTHOG_E2E_ENVIRONMENT,
      app_platform: 'web',
      app_name: POSTHOG_E2E_PROJECT_NAME,
      app_version: appVersion,
      is_internal: false,
      company_id: E2E_SESSION_USER.companyId,
    });
  }

  // Sair: o evento sai com o usuário ainda identificado, antes do reset.
  expect(recorder.uniqueEvents('user_signed_out')[0]?.properties).toMatchObject(
    { distinct_id: E2E_SESSION_USER.id }
  );

  const allNames = eventNames(recorder);
  expect(allNames.filter((name) => !name.startsWith('$'))).toEqual(
    BASE_EVENT_NAMES
  );
  writeObservation(testInfo, 'dollar-events.json', {
    names: allNames.filter((name) => name.startsWith('$')),
    orderOfFirstAppearance: recorder.uniqueEvents().map((sent) => sent.event),
  });

  expect(api.unhandled).toEqual([]);
  expectCleanTraffic(recorder);
});

test('o autocapture em login e cadastro não leva o que foi digitado', async ({
  page,
  context,
}, testInfo) => {
  const session = createSessionApi({ signedIn: false });
  // Login e cadastro recusados: a pessoa continua na tela, com os campos
  // preenchidos, enquanto o SDK captura os cliques.
  const handler: ApiHandler = (request) =>
    request.method() === 'POST' && request.url().includes('/client/session/')
      ? { status: 400, json: { message: 'Dados inválidos.' } }
      : session.handler(request);
  const recorder = await recordPosthog(context, handler);

  await page.goto('/login');
  await page.getByLabel('E-mail').fill(TYPED_EMAIL);
  await page.getByLabel('Senha').fill(TYPED_PASSWORD);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();

  await page.getByRole('link', { name: 'Criar conta' }).click();
  await expect(page).toHaveURL(/\/signup$/);
  await page.getByLabel('Nome').fill(TYPED_NAME);
  await page.getByLabel('E-mail').fill(TYPED_EMAIL);
  await page.getByLabel('Senha', { exact: true }).fill(TYPED_PASSWORD);
  await page.getByLabel('Confirmar senha').fill(TYPED_PASSWORD);
  await page.getByRole('button', { name: 'Criar conta' }).click();

  // Sem `$autocapture`, o teste não provaria nada.
  await expect
    .poll(() => recorder.uniqueEvents('$autocapture').length, {
      timeout: 15_000,
    })
    .toBeGreaterThanOrEqual(1);
  await page.waitForTimeout(ONE_FLUSH_WINDOW_MS);
  await recorder.attachBodies(testInfo);

  const autocaptured = recorder.uniqueEvents('$autocapture');
  writeObservation(testInfo, 'autocapture.json', {
    count: autocaptured.length,
    firstElementsChain: autocaptured[0]?.properties.$elements_chain,
    hasElementsArray: autocaptured.some(
      (sent) => sent.properties.$elements !== undefined
    ),
    firstPropertyKeys: Object.keys(autocaptured[0]?.properties ?? {}).sort(),
  });

  for (const typed of [TYPED_NAME, TYPED_EMAIL, TYPED_PASSWORD]) {
    expect(recorder.bodies.filter((body) => body.includes(typed))).toEqual([]);
  }
  expectCleanTraffic(recorder);
});
