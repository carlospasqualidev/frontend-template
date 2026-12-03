import { createHmac } from 'node:crypto';

import { expect, request, test, type Page } from '@playwright/test';

import {
  isLoginResponse,
  isValidateResponse,
  newAdminApiContext,
  SEED_ADMIN,
  SERVER_API_URL,
  serverApiUrl,
} from './helpers/serverApi';
import {
  login,
  readSessionUserInMemory,
  type SessionUser,
} from './helpers/session';
import { ADMIN_STORAGE_STATE } from './helpers/storageState';

// Sessão contra o server real, pela tela de login: cookie HTTP-only `token`
// gravado pelo server, validado em `GET /client/users/me`; o menu segue as
// permissões da sessão, e sair devolve as rotas protegidas ao login. Só o
// teste do login entra pela tela; o de sair parte da sessão do admin aberta
// pelo `globalSetup` (sair só apaga o cookie deste navegador: o JWT não é
// revogado, e a sessão guardada continua valendo para os outros specs).
const serverOrigin = new URL(SERVER_API_URL).origin;

function sidebarOf(page: Page) {
  return page.locator('[data-sidebar="sidebar"]');
}

async function expectAdministrationMenu(page: Page): Promise<void> {
  const sidebar = sidebarOf(page);
  const administration = sidebar.getByRole('button', {
    name: /Administração/,
  });

  if ((await administration.getAttribute('aria-expanded')) !== 'true') {
    await administration.click();
  }

  await expect(sidebar.getByRole('link', { name: 'Usuários' })).toBeVisible();
  await expect(sidebar.getByRole('link', { name: 'Cargos' })).toBeVisible();
  await expect(sidebar.getByRole('link', { name: 'Auditoria' })).toBeVisible();
  await expect(
    sidebar.getByRole('link', { name: 'Configurações' })
  ).toBeVisible();
}

function base64Url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

/** JWT HS256 como o do server (`subject` = id do usuário), com `iat` e `exp` dados. */
function signSessionToken(
  secret: string,
  userId: string,
  { iat, exp }: { iat: number; exp: number }
): string {
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64Url(JSON.stringify({ sub: userId, iat, exp }));
  const signature = createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest();
  return `${header}.${payload}.${base64Url(signature)}`;
}

async function findSessionCookie(page: Page) {
  const cookies = await page.context().cookies(serverOrigin);
  return cookies.find((cookie) => cookie.name === 'token');
}

test.describe('Sessão contra o server real', () => {
  test('abrir o app sem sessão vai ao login, sem toast de erro', async ({
    page,
  }) => {
    const validation = page.waitForResponse(isValidateResponse);
    await page.goto('/');

    expect((await validation).status()).toBe(401);
    await expect(page).toHaveURL(/\/login$/);
    await expect(
      page.getByRole('heading', { name: 'Bem-vindo de volta' })
    ).toBeVisible();
    // Contagem de uma vez, sem `toHaveCount(0)`: essa asserção espera, e passaria
    // quando o toast some sozinho (4 s). O toast do 401 sairia antes do
    // redirecionamento: na tela de login ele já estaria na página.
    expect(await page.locator('[data-sonner-toast]').count()).toBe(0);
  });

  test('R1 - o admin entra, vê Usuários, Cargos, Auditoria e Configurações, recarregar mantém a sessão, e a sessão em memória traz o companyId do server', async ({
    page,
  }) => {
    const loginResponse = page.waitForResponse(isLoginResponse);
    await login(page, SEED_ADMIN);
    const loginBody = (await (await loginResponse).json()) as {
      user: SessionUser;
    };

    const greeting = page.getByRole('heading', { level: 1, name: /Admin$/ });
    await expect(greeting).toBeVisible();
    await expectAdministrationMenu(page);

    // Contrato da sessão com a empresa (ADA-1.13): o server manda o
    // `companyId` no login e o front o guarda no usuário da sessão.
    expect(loginBody.user.companyId).toEqual(expect.any(String));
    expect(await readSessionUserInMemory(page)).toMatchObject({
      id: loginBody.user.id,
      companyId: loginBody.user.companyId,
    });

    // O cookie é do server e HTTP-only: o JavaScript da página não o lê.
    expect(await findSessionCookie(page)).toMatchObject({ httpOnly: true });
    expect(await page.evaluate(() => document.cookie)).not.toContain('token=');

    const validation = page.waitForResponse(isValidateResponse);
    await page.reload();

    const validationResponse = await validation;
    expect(validationResponse.status()).toBe(200);
    await expect(page).not.toHaveURL(/\/login$/);
    await expect(greeting).toBeVisible();
    await expectAdministrationMenu(page);

    // Na carga, o mesmo contrato pelo `GET /client/users/me`.
    const validationBody = (await validationResponse.json()) as {
      user: SessionUser;
    };
    expect(validationBody.user.companyId).toBe(loginBody.user.companyId);
    expect(await readSessionUserInMemory(page)).toMatchObject({
      id: loginBody.user.id,
      companyId: loginBody.user.companyId,
    });
  });

  // Sessão que venceu com o app fechado: o navegador ainda manda o cookie e o
  // server recusa o JWT vencido. O JWT é assinado aqui com o segredo do server
  // dos e2e (`E2E_JWT_SECRET`, o `JWT_SECRET` dele), com o `exp` no passado:
  // esperar as horas do `SESSION_TTL_HOURS` não cabe num teste. Sem o segredo,
  // o caso não roda.
  test.describe('sessão expirada', () => {
    const jwtSecret = process.env.E2E_JWT_SECRET;
    test.skip(!jwtSecret, 'Defina E2E_JWT_SECRET com o JWT_SECRET do server.');

    test('F4 - abrir o app com a sessão expirada vai ao login, sem toast de erro', async ({
      page,
    }) => {
      const admin = await newAdminApiContext();
      let adminId: string;
      try {
        const me = await admin.get(serverApiUrl('/client/users/me'));
        await expect(me).toBeOK();
        ({
          user: { id: adminId },
        } = (await me.json()) as { user: { id: string } });
      } finally {
        await admin.dispose();
      }

      const secret = jwtSecret ?? '';
      const nowSeconds = Math.floor(Date.now() / 1000);

      // Controle: um JWT válido assinado igual é aceito. Sem isso, um segredo
      // errado em `E2E_JWT_SECRET` também daria 401 e o caso passaria sem
      // provar a expiração.
      const validToken = signSessionToken(secret, adminId, {
        iat: nowSeconds,
        exp: nowSeconds + 60 * 60,
      });
      const control = await request.newContext();
      try {
        const controlMe = await control.get(serverApiUrl('/client/users/me'), {
          headers: { Authorization: `Bearer ${validToken}` },
        });
        expect(controlMe.status()).toBe(200);
      } finally {
        await control.dispose();
      }

      await page.context().addCookies([
        {
          name: 'token',
          value: signSessionToken(secret, adminId, {
            iat: nowSeconds - 13 * 60 * 60,
            exp: nowSeconds - 60 * 60,
          }),
          url: serverOrigin,
          httpOnly: true,
          sameSite: 'Lax',
        },
      ]);

      const validation = page.waitForResponse(isValidateResponse);
      await page.goto('/settings');

      const validationResponse = await validation;
      expect(validationResponse.status()).toBe(401);
      expect(await validationResponse.json()).toMatchObject({
        message: 'Sessão inválida ou expirada.',
      });
      await expect(page).toHaveURL(/\/login$/);
      await expect(
        page.getByRole('heading', { name: 'Bem-vindo de volta' })
      ).toBeVisible();
      expect(await page.locator('[data-sonner-toast]').count()).toBe(0);
      // A saída do boot pede ao server que apague o cookie recusado.
      expect(await findSessionCookie(page)).toBeUndefined();
    });
  });

  test.describe('com a sessão aberta', () => {
    test.use({ storageState: ADMIN_STORAGE_STATE });

    test('sair volta ao login, e a rota protegida depois redireciona para o login', async ({
      page,
    }) => {
      await page.goto('/');
      expect(await findSessionCookie(page)).toMatchObject({ httpOnly: true });

      await page.getByRole('button', { name: /admin@admin\.com/ }).click();
      await page.getByRole('menuitem', { name: 'Sair' }).click();
      await expect(page).toHaveURL(/\/login$/);
      expect(await findSessionCookie(page)).toBeUndefined();

      const validation = page.waitForResponse(isValidateResponse);
      await page.goto('/settings');

      expect((await validation).status()).toBe(401);
      await expect(page).toHaveURL(/\/login$/);
    });
  });
});
