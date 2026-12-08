import { expect, test, type Page } from '@playwright/test';

import {
  expectCleanTraffic,
  ONE_FLUSH_WINDOW_MS,
  POSTHOG_E2E_KEY,
  recordPosthog,
  type ApiHandler,
  type PosthogRecorder,
  type SentEvent,
} from './helpers/posthog';
import { createSessionApi, E2E_SESSION_USER } from './helpers/sessionApi';

/**
 * Identidade no build de produção, ao longo do ciclo anônimo, login, saída e
 * nova carga. O `resetAnalyticsUser` (`src/lib/analyticsUser.ts`) só reseta
 * quando o SDK guarda uma pessoa identificada, lendo a chave `$user_state`
 * escrita à mão em `src/lib/posthog.ts`: se a chave ou o valor divergirem do
 * que o SDK grava, ou a saída deixa de trocar o `distinct_id`, ou a carga
 * anônima passa a trocá-lo. Os dois lados ficam provados aqui, pelo que o SDK
 * envia e pelo que ele persiste no navegador.
 */

interface PersistedIdentity {
  distinctId: unknown;
  userState: unknown;
}

/** O que o SDK persistiu no `localStorage` (`ph_<chave>_posthog`). */
async function readPersistedIdentity(page: Page): Promise<PersistedIdentity> {
  return page.evaluate((storageKey) => {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? '{}') as {
      distinct_id?: unknown;
      $user_state?: unknown;
    };
    return {
      distinctId: stored.distinct_id,
      userState: stored.$user_state,
    };
  }, `ph_${POSTHOG_E2E_KEY}_posthog`);
}

function eventTime(sent: SentEvent): number {
  return Date.parse(sent.timestamp ?? '');
}

/** `$pageview` de um caminho enviado depois de um instante (relógio do navegador). */
function pageviewsAfter(
  recorder: PosthogRecorder,
  pathname: string,
  after: number
): SentEvent[] {
  return recorder
    .uniqueEvents('$pageview')
    .filter(
      (sent) =>
        sent.properties.$pathname === pathname && eventTime(sent) > after
    );
}

async function browserNow(page: Page): Promise<number> {
  return page.evaluate(() => Date.now());
}

async function signOutFromMenu(page: Page): Promise<void> {
  await page.getByRole('button', { name: E2E_SESSION_USER.email }).click();
  await page.getByRole('menuitem', { name: 'Sair' }).click();
  await expect(page).toHaveURL(/\/login$/);
}

test('I1 - login, sair e nova carga: a saída troca o distinct_id e a carga anônima seguinte não reseta de novo', async ({
  page,
  context,
}, testInfo) => {
  const api = createSessionApi({ signedIn: false });
  const recorder = await recordPosthog(context, api.handler);

  // Anônimo: a carga do /login sai com o id anônimo do navegador.
  await page.goto('/login');
  await expect
    .poll(() => pageviewsAfter(recorder, '/login', 0).length, {
      timeout: 15_000,
    })
    .toBeGreaterThanOrEqual(1);
  const anonymousBeforeLogin = pageviewsAfter(recorder, '/login', 0)[0]
    ?.properties.distinct_id;
  expect(anonymousBeforeLogin).toEqual(expect.any(String));
  expect(anonymousBeforeLogin).not.toBe(E2E_SESSION_USER.id);
  expect(await readPersistedIdentity(page)).toMatchObject({
    distinctId: anonymousBeforeLogin,
  });

  // Login pela tela: o SDK passa a guardar a pessoa identificada.
  await page.getByLabel('E-mail').fill(E2E_SESSION_USER.email);
  await page.getByLabel('Senha').fill('Senha-Ficticia-1');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(
    page.getByRole('button', { name: E2E_SESSION_USER.email })
  ).toBeVisible();
  expect(await readPersistedIdentity(page)).toEqual({
    distinctId: E2E_SESSION_USER.id,
    userState: 'identified',
  });

  // Sair: o reset troca o id e volta o estado a anônimo.
  const beforeSignOut = await browserNow(page);
  await signOutFromMenu(page);
  const afterSignOut = await readPersistedIdentity(page);
  expect(afterSignOut.userState).toBe('anonymous');
  expect(afterSignOut.distinctId).toEqual(expect.any(String));
  expect(afterSignOut.distinctId).not.toBe(E2E_SESSION_USER.id);
  expect(afterSignOut.distinctId).not.toBe(anonymousBeforeLogin);

  await expect
    .poll(() => pageviewsAfter(recorder, '/login', beforeSignOut).length, {
      timeout: 15_000,
    })
    .toBeGreaterThanOrEqual(1);
  expect(
    pageviewsAfter(recorder, '/login', beforeSignOut).map(
      (sent) => sent.properties.distinct_id
    )
  ).toEqual(
    pageviewsAfter(recorder, '/login', beforeSignOut).map(
      () => afterSignOut.distinctId
    )
  );

  // Nova carga sem sessão, por uma rota protegida: a validação do boot recusa
  // (`GET /client/users/me` 401), zera o usuário (`setUser(null)`) e manda ao
  // login. Já anônimo, o id não muda.
  const beforeReload = await browserNow(page);
  const validation = page.waitForResponse((response) =>
    response.url().endsWith('/client/users/me')
  );
  await page.goto('/');
  expect((await validation).status()).toBe(401);
  await expect(page).toHaveURL(/\/login$/);

  await expect
    .poll(() => pageviewsAfter(recorder, '/login', beforeReload).length, {
      timeout: 15_000,
    })
    .toBeGreaterThanOrEqual(1);
  await page.waitForTimeout(ONE_FLUSH_WINDOW_MS);
  await recorder.attachBodies(testInfo);

  expect(await readPersistedIdentity(page)).toEqual(afterSignOut);
  const afterReload = recorder
    .uniqueEvents()
    .filter((sent) => eventTime(sent) > beforeReload);
  expect(afterReload.length).toBeGreaterThan(0);
  expect([
    ...new Set(afterReload.map((sent) => sent.properties.distinct_id)),
  ]).toEqual([afterSignOut.distinctId]);

  expect(api.unhandled).toEqual([]);
  expectCleanTraffic(recorder);
});

test('I2 - sessão expirada na carga com a pessoa ainda identificada: reseta a identidade, sem user_signed_out', async ({
  page,
  context,
}, testInfo) => {
  const session = createSessionApi({ signedIn: true });
  let sessionExpired = false;
  // A sessão expira com o app fechado: a próxima validação é recusada.
  const handler: ApiHandler = (request) =>
    sessionExpired && request.url().endsWith('/client/users/me')
      ? { status: 401, json: { message: 'Sessão inválida ou expirada.' } }
      : session.handler(request);
  const recorder = await recordPosthog(context, handler);

  await page.goto('/');
  await expect(
    page.getByRole('button', { name: E2E_SESSION_USER.email })
  ).toBeVisible();
  expect(await readPersistedIdentity(page)).toEqual({
    distinctId: E2E_SESSION_USER.id,
    userState: 'identified',
  });

  sessionExpired = true;
  const beforeReload = await browserNow(page);
  const validation = page.waitForResponse((response) =>
    response.url().endsWith('/client/users/me')
  );
  await page.reload();
  expect((await validation).status()).toBe(401);
  await expect(page).toHaveURL(/\/login$/);

  const afterBoot = await readPersistedIdentity(page);
  expect(afterBoot.userState).toBe('anonymous');
  expect(afterBoot.distinctId).toEqual(expect.any(String));
  expect(afterBoot.distinctId).not.toBe(E2E_SESSION_USER.id);

  await expect
    .poll(() => pageviewsAfter(recorder, '/login', beforeReload).length, {
      timeout: 15_000,
    })
    .toBeGreaterThanOrEqual(1);
  await page.waitForTimeout(ONE_FLUSH_WINDOW_MS);
  await recorder.attachBodies(testInfo);

  expect(
    pageviewsAfter(recorder, '/login', beforeReload).map(
      (sent) => sent.properties.distinct_id
    )
  ).toEqual(
    pageviewsAfter(recorder, '/login', beforeReload).map(
      () => afterBoot.distinctId
    )
  );
  // Ninguém saiu por ação própria: a sessão expirada não vira user_signed_out.
  expect(recorder.uniqueEvents('user_signed_out')).toEqual([]);
  expect(session.unhandled).toEqual([]);
  expectCleanTraffic(recorder);
});

const OTHER_SESSION_USER = {
  ...E2E_SESSION_USER,
  id: 'user-ficticio-3',
  name: 'Terceira Pessoa Ficticia',
  email: 'terceira.pessoa@exemplo.com',
};

test('I4 - /login aberto com a identidade antiga no navegador e login como outra pessoa: o $identify sai para a nova, com id anônimo novo, e os eventos seguintes são dela', async ({
  page,
  context,
}, testInfo) => {
  const session = createSessionApi({ signedIn: true });
  let sessionExpired = false;
  let loggedInAsOther = false;
  const handler: ApiHandler = (request) => {
    const isMe = request.url().endsWith('/client/users/me');
    if (loggedInAsOther && isMe) {
      return { json: { user: OTHER_SESSION_USER } };
    }
    if (request.url().endsWith('/client/session/login')) {
      loggedInAsOther = true;
      return { json: { success: true, user: OTHER_SESSION_USER } };
    }
    return sessionExpired && isMe
      ? { status: 401, json: { message: 'Sessão inválida ou expirada.' } }
      : session.handler(request);
  };
  const recorder = await recordPosthog(context, handler);

  await page.goto('/');
  await expect(
    page.getByRole('button', { name: E2E_SESSION_USER.email })
  ).toBeVisible();
  expect(await readPersistedIdentity(page)).toEqual({
    distinctId: E2E_SESSION_USER.id,
    userState: 'identified',
  });

  // Sessão expirada com o app fechado, e outra pessoa abre o /login no mesmo
  // navegador: a tela não troca a identidade (resíduo aceito: o $pageview e o
  // autocapture dela ainda caem na pessoa anterior).
  sessionExpired = true;
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Entrar' })).toBeVisible();
  expect(await readPersistedIdentity(page)).toEqual({
    distinctId: E2E_SESSION_USER.id,
    userState: 'identified',
  });

  const beforeLogin = await browserNow(page);
  await page.getByLabel('E-mail').fill(OTHER_SESSION_USER.email);
  await page.getByLabel('Senha').fill('Senha-Ficticia-1');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(
    page.getByRole('button', { name: OTHER_SESSION_USER.email })
  ).toBeVisible();

  expect(await readPersistedIdentity(page)).toEqual({
    distinctId: OTHER_SESSION_USER.id,
    userState: 'identified',
  });
  await expect
    .poll(() => pageviewsAfter(recorder, '/', beforeLogin).length, {
      timeout: 15_000,
    })
    .toBeGreaterThanOrEqual(1);
  await page.waitForTimeout(ONE_FLUSH_WINDOW_MS);
  await recorder.attachBodies(testInfo);

  const identifies = recorder
    .uniqueEvents('$identify')
    .filter((sent) => eventTime(sent) > beforeLogin);
  expect(identifies).toHaveLength(1);
  const [identify] = identifies;
  expect(identify?.properties.distinct_id).toBe(OTHER_SESSION_USER.id);
  expect(identify?.properties.$anon_distinct_id).toEqual(expect.any(String));
  expect(identify?.properties.$anon_distinct_id).not.toBe(E2E_SESSION_USER.id);
  expect(identify?.properties.$anon_distinct_id).not.toBe(
    OTHER_SESSION_USER.id
  );

  expect(
    pageviewsAfter(recorder, '/', beforeLogin).map(
      (sent) => sent.properties.distinct_id
    )
  ).toEqual(
    pageviewsAfter(recorder, '/', beforeLogin).map(() => OTHER_SESSION_USER.id)
  );
  // O primeiro evento depois do `setUser` já sai na pessoa nova: protege a
  // ordem reset, identify, evento.
  const signedIn = recorder
    .uniqueEvents('user_signed_in')
    .filter((sent) => eventTime(sent) > beforeLogin);
  expect(signedIn).toHaveLength(1);
  expect(signedIn[0]?.properties.distinct_id).toBe(OTHER_SESSION_USER.id);
  expect(recorder.uniqueEvents('user_signed_out')).toEqual([]);
  expect(session.unhandled).toEqual([]);
  expectCleanTraffic(recorder);
});

test('I5 - duas abas: abrir o /login numa aba sem entrar não apaga a identidade da outra', async ({
  page,
  context,
}) => {
  const session = createSessionApi({ signedIn: true });
  const recorder = await recordPosthog(context, session.handler);

  await page.goto('/');
  await expect(
    page.getByRole('button', { name: E2E_SESSION_USER.email })
  ).toBeVisible();
  const identityOfFirstTab = {
    distinctId: E2E_SESSION_USER.id,
    userState: 'identified',
  };
  expect(await readPersistedIdentity(page)).toEqual(identityOfFirstTab);

  // Carga direta na segunda aba: o `sessionUserRef` dela nasce vazio.
  const secondTab = await context.newPage();
  await secondTab.goto('/login');
  await expect(secondTab.getByRole('button', { name: 'Entrar' })).toBeVisible();
  await secondTab.waitForTimeout(ONE_FLUSH_WINDOW_MS);

  expect(await readPersistedIdentity(secondTab)).toEqual(identityOfFirstTab);
  expect(await readPersistedIdentity(page)).toEqual(identityOfFirstTab);
  expect(recorder.uniqueEvents('user_signed_out')).toEqual([]);
  expect(session.unhandled).toEqual([]);
  expectCleanTraffic(recorder);
});

test('I3 - inatividade numa aba e saída recebida na outra: um user_signed_out só, da aba de origem, e as duas no login', async ({
  page,
  context,
}, testInfo) => {
  const api = createSessionApi({ signedIn: true });
  const recorder = await recordPosthog(context, api.handler);
  const idleMinutes = E2E_SESSION_USER.idleTimeoutMinutes;

  // Relógio do teste: a inatividade passa sem esperar de verdade.
  await page.clock.install();
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: E2E_SESSION_USER.email })
  ).toBeVisible();

  // A segunda aba abre 10 minutos depois: o prazo dela vence depois do da
  // primeira, e a saída dela só pode vir da primeira.
  await page.clock.fastForward('10:00');
  const otherTab = await context.newPage();
  await otherTab.goto('/');
  await expect(
    otherTab.getByRole('button', { name: E2E_SESSION_USER.email })
  ).toBeVisible();

  await page.clock.fastForward(`${idleMinutes - 10 + 1}:00`);

  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByText('Sessão encerrada por inatividade.')
  ).toBeVisible();
  // Na outra aba, só a ida ao login: o salto do relógio do contexto pode
  // chegar a ela depois do aviso e disparar de uma vez o tempo do toast.
  await expect(otherTab).toHaveURL(/\/login$/);

  await expect
    .poll(() => recorder.uniqueEvents('user_signed_out').length, {
      timeout: 15_000,
    })
    .toBeGreaterThanOrEqual(1);
  await page.waitForTimeout(ONE_FLUSH_WINDOW_MS);
  await recorder.attachBodies(testInfo);

  const signedOut = recorder.uniqueEvents('user_signed_out');
  expect(signedOut).toHaveLength(1);
  expect(signedOut[0]?.properties).toMatchObject({
    distinct_id: E2E_SESSION_USER.id,
    company_id: E2E_SESSION_USER.companyId,
  });

  for (const tab of [page, otherTab]) {
    const identity = await readPersistedIdentity(tab);
    expect(identity.userState).toBe('anonymous');
    expect(identity.distinctId).not.toBe(E2E_SESSION_USER.id);
  }

  expect(api.unhandled).toEqual([]);
  expectCleanTraffic(recorder);
});
