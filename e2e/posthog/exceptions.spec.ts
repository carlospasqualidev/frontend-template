import { expect, test, type Page } from '@playwright/test';

import {
  expectCleanTraffic,
  ONE_FLUSH_WINDOW_MS,
  POSTHOG_E2E_BASE_URL,
  recordPosthog,
  writeObservation,
  type ApiHandler,
  type PosthogRecorder,
  type SentEvent,
} from './helpers/posthog';
import { createSessionApi, E2E_SESSION_USER } from './helpers/sessionApi';

/**
 * Reporte de erro no build de produção: cada erro sai como um só `$exception`,
 * na pessoa da sessão quando há uma, com o nome do erro e a pilha, sem a
 * mensagem (nem nome, e-mail ou o que se digitou). Cobre o reporte explícito
 * (`reportError`, pela tela de erro da rota e pelo envio do login) e o
 * automático (`capture_exceptions`, promessa rejeitada sem `catch`).
 */

const ERROR_HEADING = /Encontramos um problema e nossa equipe foi notificada/;
const UNEXPECTED_SESSION_ERROR_MESSAGE =
  'Não foi possível concluir agora. Tente novamente em instantes.';

// Marcas únicas nas mensagens dos erros: se aparecerem num corpo, vazaram. A
// do render é multilinha, com uma linha `at` que o parser de pilha do SDK
// leria como frame; a da promessa tem nome próprio de erro e URL com `?email=`.
const RENDER_MESSAGE = `Falha simulada 7731\n    at ${E2E_SESSION_USER.name} (${E2E_SESSION_USER.email}:1:1)`;
const REJECTION_MESSAGE = `Rejeicao simulada 4417 em https://app.exemplo.test/checkout?email=${E2E_SESSION_USER.email}`;
const TYPED_EMAIL = 'digitado.unico.6620@exemplo.com';
const TYPED_PASSWORD = 'Senha-Digitada-3307';

async function waitForExceptions(
  page: Page,
  recorder: PosthogRecorder
): Promise<SentEvent[]> {
  await expect
    .poll(() => recorder.uniqueEvents('$exception').length, {
      timeout: 15_000,
    })
    .toBeGreaterThanOrEqual(1);
  // Uma janela de flush a mais: um segundo `$exception` atrasado apareceria.
  await page.waitForTimeout(ONE_FLUSH_WINDOW_MS);
  return recorder.uniqueEvents('$exception');
}

const FRAME_KEYS = new Set([
  'platform',
  'filename',
  'function',
  'lineno',
  'colno',
  'in_app',
  'chunk_id',
]);

/**
 * Cada item de `$exception_list` leva só nome, mecanismo, pilha e `value`
 * vazio. Os frames são de scripts do app (`http`), com linha e coluna, sem
 * query nem hash. `withAppFrames`: o erro nasceu no código do app, então a
 * pilha real continua (o de `page.evaluate` não tem frame de script).
 */
function expectNameAndStackOnly(
  exception: SentEvent,
  { withAppFrames }: { withAppFrames: boolean }
): void {
  const list = exception.properties.$exception_list;
  expect(Array.isArray(list)).toBe(true);
  for (const item of list as Record<string, unknown>[]) {
    expect(Object.keys(item).sort()).toEqual([
      'mechanism',
      'stacktrace',
      'type',
      'value',
    ]);
    expect(item.value).toBe('');
    expect(item.type).toMatch(/^[A-Za-z_$][\w$]*$/);
    const frames = (item.stacktrace as { frames: Record<string, unknown>[] })
      .frames;
    if (withAppFrames) expect(frames.length).toBeGreaterThan(0);
    for (const frame of frames) {
      expect(Object.keys(frame).every((key) => FRAME_KEYS.has(key))).toBe(true);
      const filename = String(frame.filename);
      expect(filename.startsWith(`${POSTHOG_E2E_BASE_URL}/assets/`)).toBe(true);
      expect(filename).toMatch(/^[^?#]+\.js$/);
      expect(typeof frame.lineno).toBe('number');
      expect(typeof frame.colno).toBe('number');
    }
  }
}

function expectNoBodyContains(
  recorder: PosthogRecorder,
  secrets: string[]
): void {
  for (const secret of secrets) {
    expect(recorder.bodies.filter((body) => body.includes(secret))).toEqual([]);
  }
}

test('erro no render de uma tela, com sessão: um $exception, na pessoa, sem a mensagem', async ({
  page,
  context,
}, testInfo) => {
  const api = createSessionApi({ signedIn: true });
  const recorder = await recordPosthog(context, api.handler);

  // O módulo da home no build (`assets/home-<hash>.js`, que só exporta a
  // tela) é trocado por um que lança no render.
  await page.route(/\/assets\/home-[^/]+\.js$/, (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `export function DashboardPage() { throw new Error(${JSON.stringify(RENDER_MESSAGE)}); }`,
    })
  );

  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: ERROR_HEADING })
  ).toBeVisible();

  const exceptions = await waitForExceptions(page, recorder);
  await recorder.attachBodies(testInfo);
  writeObservation(testInfo, 'exception.json', exceptions);

  expect(exceptions).toHaveLength(1);
  const [exception] = exceptions;
  expect(exception?.properties.distinct_id).toBe(E2E_SESSION_USER.id);
  expectNameAndStackOnly(exception!, { withAppFrames: true });
  expectNoBodyContains(recorder, [
    'Falha simulada 7731',
    E2E_SESSION_USER.name,
    E2E_SESSION_USER.email,
  ]);
  expect(api.unhandled).toEqual([]);
  expectCleanTraffic(recorder);
});

test('resposta fora do contrato no login: o mesmo aviso de hoje e um $exception, sem o que se digitou', async ({
  page,
  context,
}, testInfo) => {
  const api = createSessionApi({ signedIn: false });
  const handler: ApiHandler = (request) =>
    new URL(request.url()).pathname.endsWith('/client/session/login')
      ? { json: { success: true, user: { id: 123 } } }
      : api.handler(request);
  const recorder = await recordPosthog(context, handler);

  await page.goto('/login');
  await page.getByLabel('E-mail').fill(TYPED_EMAIL);
  await page.getByLabel('Senha').fill(TYPED_PASSWORD);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByText(UNEXPECTED_SESSION_ERROR_MESSAGE)).toBeVisible();

  const exceptions = await waitForExceptions(page, recorder);
  await recorder.attachBodies(testInfo);
  writeObservation(testInfo, 'exception.json', exceptions);

  expect(exceptions).toHaveLength(1);
  expectNameAndStackOnly(exceptions[0]!, { withAppFrames: true });
  expectNoBodyContains(recorder, [TYPED_EMAIL, TYPED_PASSWORD]);
  expect(api.unhandled).toEqual([]);
  expectCleanTraffic(recorder);
});

test('promessa rejeitada sem catch: o autocapture manda um $exception, sem a mensagem', async ({
  page,
  context,
}, testInfo) => {
  const api = createSessionApi({ signedIn: false });
  const recorder = await recordPosthog(context, api.handler);

  await page.goto('/login');
  await expect(page.getByLabel('E-mail')).toBeVisible();
  await page.evaluate((message) => {
    setTimeout(() => {
      const error = new Error(message);
      error.name = 'PaymentDeclined';
      void Promise.reject(error);
    });
  }, REJECTION_MESSAGE);

  const exceptions = await waitForExceptions(page, recorder);
  await recorder.attachBodies(testInfo);
  writeObservation(testInfo, 'exception.json', exceptions);

  expect(exceptions).toHaveLength(1);
  const list = exceptions[0]?.properties.$exception_list as Record<
    string,
    unknown
  >[];
  expect(list[0]?.mechanism).toMatchObject({ handled: false });
  expect(list[0]?.type).toBe('PaymentDeclined');
  expectNameAndStackOnly(exceptions[0]!, { withAppFrames: false });
  expectNoBodyContains(recorder, [
    'Rejeicao simulada 4417',
    'checkout',
    E2E_SESSION_USER.email,
  ]);
  expectCleanTraffic(recorder);
});
