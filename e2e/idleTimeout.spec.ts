import {
  expect,
  test,
  type APIRequestContext,
  type Page,
  type Response,
} from '@playwright/test';

import {
  isValidateResponse,
  newAdminApiContext,
  readSystemConfigValue,
  SERVER_API_URL,
  serverApiUrl,
  writeSystemConfigValue,
} from './helpers/serverApi';
import { MANAGER_STORAGE_STATE } from './helpers/storageState';

const IDLE_TIMEOUT_KEY = 'security.idleTimeoutMinutes';
// O aviso abre 60 s antes do fim: com 2 minutos, aos 60 s de inatividade (com
// o padrão de 20, só aos 19 minutos).
const COMPANY_IDLE_MINUTES = '2';
// `defaultValue` da chave no catálogo do server (`systemConfig.catalog.ts`).
const CATALOG_IDLE_MINUTES = '20';

// Em milissegundos, para o `page.clock.fastForward`, sem montar "mm:ss" à mão.
const COMPANY_IDLE_MS = Number(COMPANY_IDLE_MINUTES) * 60_000;

const serverOrigin = new URL(SERVER_API_URL).origin;

function isLogoutResponse(response: Response): boolean {
  return (
    response.request().method() === 'POST' &&
    response.url() === serverApiUrl('/client/session/logout')
  );
}

async function findSessionCookie(page: Page) {
  const cookies = await page.context().cookies(serverOrigin);
  return cookies.find((cookie) => cookie.name === 'token');
}

// O tempo de inatividade da sessão vem do server já resolvido (usuário →
// `security.idleTimeoutMinutes` da empresa → 20) a cada leitura da sessão. O
// preparo grava a configuração da empresa pelo admin (`PATCH
// /client/system-configs`), e quem entra é o gestor do `globalSetup`, sem
// tempo próprio; o fim devolve o valor anterior.
test.describe('Tempo de inatividade da sessão', () => {
  test.use({ storageState: MANAGER_STORAGE_STATE });

  let admin: APIRequestContext | undefined;
  let idleMinutesToRestore: string | undefined;

  test.beforeAll(async () => {
    admin = await newAdminApiContext();
    const currentIdleMinutes = await readSystemConfigValue(
      admin,
      IDLE_TIMEOUT_KEY
    );
    // Já com o valor do teste, uma execução anterior parou antes de restaurar:
    // o valor de antes dela se perdeu, e a empresa volta ao padrão.
    idleMinutesToRestore =
      currentIdleMinutes === COMPANY_IDLE_MINUTES
        ? CATALOG_IDLE_MINUTES
        : currentIdleMinutes;
    await writeSystemConfigValue(admin, IDLE_TIMEOUT_KEY, COMPANY_IDLE_MINUTES);
  });

  test.afterAll(async () => {
    try {
      if (admin && idleMinutesToRestore !== undefined) {
        await writeSystemConfigValue(
          admin,
          IDLE_TIMEOUT_KEY,
          idleMinutesToRestore
        );
      }
    } finally {
      await admin?.dispose();
    }
  });

  test('segue a configuração da empresa gravada no preparo', async ({
    page,
  }) => {
    // Relógio controlado pelo teste: a inatividade passa sem esperar de verdade.
    await page.clock.install();

    const validation = page.waitForResponse(isValidateResponse);
    await page.goto('/');

    const { user: sessionUser } = (await (await validation).json()) as {
      user: { idleTimeoutMinutes: number };
    };
    expect(sessionUser.idleTimeoutMinutes).toBe(Number(COMPANY_IDLE_MINUTES));
    await expect(
      page.getByRole('heading', { level: 1, name: /Pessoa$/ })
    ).toBeVisible();

    const warning = page.getByRole('dialog', {
      name: 'Sessão prestes a expirar',
    });

    await page.clock.fastForward('00:50');
    await expect(warning).toBeHidden();

    await page.clock.fastForward('00:20');
    await expect(warning).toBeVisible();
  });

  test('F2 - sem atividade até o fim do aviso, a sessão sai: login com o aviso, cookie apagado e rota protegida recusada', async ({
    page,
  }) => {
    await page.clock.install();
    await page.goto('/');
    await expect(
      page.getByRole('heading', { level: 1, name: /Pessoa$/ })
    ).toBeVisible();

    const logout = page.waitForResponse(isLogoutResponse);
    await page.clock.fastForward(COMPANY_IDLE_MS + 1_000);

    expect((await logout).status()).toBe(200);
    await expect(page).toHaveURL(/\/login$/);
    await expect(
      page.getByText('Sessão encerrada por inatividade.')
    ).toBeVisible();
    expect(await findSessionCookie(page)).toBeUndefined();

    const validation = page.waitForResponse(isValidateResponse);
    await page.goto('/users');
    expect((await validation).status()).toBe(401);
    await expect(page).toHaveURL(/\/login$/);
  });

  test('F3 - a saída por inatividade numa aba encerra a outra aba aberta', async ({
    page,
    context,
  }) => {
    await page.clock.install();
    await page.goto('/');
    await expect(
      page.getByRole('heading', { level: 1, name: /Pessoa$/ })
    ).toBeVisible();

    // A segunda aba abre 30 s depois: o prazo dela vence depois do da
    // primeira, e a saída dela só pode vir do aviso da primeira.
    await page.clock.fastForward('00:30');
    const otherTab = await context.newPage();
    await otherTab.goto('/');
    await expect(
      otherTab.getByRole('heading', { level: 1, name: /Pessoa$/ })
    ).toBeVisible();

    // Somando os 30 s de antes, passa 5 s do prazo da primeira aba e fica
    // 25 s antes do da segunda.
    await page.clock.fastForward(COMPANY_IDLE_MS - 60_000 + 35_000);

    await expect(page).toHaveURL(/\/login$/);
    await expect(
      page.getByText('Sessão encerrada por inatividade.')
    ).toBeVisible();
    // Na outra aba, só a ida ao login: o salto do relógio do contexto pode
    // chegar a ela depois do aviso e disparar de uma vez o tempo do toast.
    await expect(otherTab).toHaveURL(/\/login$/);
    expect(await findSessionCookie(page)).toBeUndefined();
  });
});
