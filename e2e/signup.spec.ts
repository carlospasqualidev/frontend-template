import { execFileSync } from 'node:child_process';

import {
  expect,
  test,
  type APIRequestContext,
  type Page,
  type Response,
} from '@playwright/test';

import {
  deleteUserByEmail,
  newAdminApiContext,
  serverApiUrl,
  uniqueSuffix,
} from './helpers/serverApi';
import { readSessionUserInMemory } from './helpers/session';

/*
 * Cadastro pela tela contra o server real, no modo single-tenant (padrão do
 * server, `SINGLE_TENANT`): quem se cadastra entra na empresa do seed, sem
 * cargo, e a sessão guarda o `companyId` dela. Sem essa empresa, o register
 * responde 503 e a tela mostra a mensagem do server num toast, sem criar nada.
 *
 * Cada cadastro gasta um do limite de register do server (10 por minuto por
 * IP, contador à parte do login). Quem a tela cria sai no `afterAll`.
 */

const UNAVAILABLE_MESSAGE =
  'Cadastro indisponível no momento. Fale com o administrador do sistema.';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface SignupData {
  name: string;
  email: string;
  password: string;
}

function newSignupData(firstName: string): SignupData {
  const suffix = uniqueSuffix();
  return {
    name: `${firstName} Cadastro E2E ${suffix}`,
    email: `e2e.cadastro.${suffix}@example.com`,
    password: `senha-${suffix}`,
  };
}

function isRegisterResponse(response: Response): boolean {
  return (
    response.request().method() === 'POST' &&
    response.url() === serverApiUrl('/client/session/register')
  );
}

async function fillSignupFromLogin(page: Page, data: SignupData) {
  await page.goto('/login');
  await page.getByRole('link', { name: 'Criar conta' }).click();
  await expect(page).toHaveURL(/\/signup$/);
  await page.getByLabel('Nome').fill(data.name);
  await page.getByLabel('E-mail').fill(data.email);
  await page.getByLabel('Senha', { exact: true }).fill(data.password);
  await page.getByLabel('Confirmar senha').fill(data.password);
}

async function readAdminCompanyId(admin: APIRequestContext): Promise<string> {
  const response = await admin.get(serverApiUrl('/client/users/me'));
  await expect(response).toBeOK();
  const { user } = (await response.json()) as { user: { companyId: string } };
  expect(user.companyId).toMatch(UUID_PATTERN);
  return user.companyId;
}

async function findUsersByEmail(
  admin: APIRequestContext,
  email: string
): Promise<{ email: string }[]> {
  const response = await admin.get(serverApiUrl('/client/users'), {
    params: { search: email, pageSize: 100 },
  });
  await expect(response).toBeOK();
  const { users } = (await response.json()) as { users: { email: string }[] };
  return users.filter((user) => user.email === email);
}

test.describe('Cadastro contra o server real (single-tenant)', () => {
  let admin: APIRequestContext;
  const createdEmails: string[] = [];

  test.beforeAll(async () => {
    admin = await newAdminApiContext();
  });

  test.afterAll(async () => {
    try {
      for (const email of createdEmails) {
        await deleteUserByEmail(admin, email);
      }
    } finally {
      await admin.dispose();
    }
  });

  test('S1 - cadastro pela tela entra na empresa do seed, sem cargo, e a sessão guarda o companyId', async ({
    page,
  }) => {
    const data = newSignupData('Ícaro');
    createdEmails.push(data.email);
    const adminCompanyId = await readAdminCompanyId(admin);

    await fillSignupFromLogin(page, data);
    const register = page.waitForResponse(isRegisterResponse);
    await page.getByRole('button', { name: 'Criar conta' }).click();

    const registerResponse = await register;
    expect(registerResponse.status()).toBe(201);
    const { user: registered } = (await registerResponse.json()) as {
      user: { companyId: string; permissions: string[] };
    };
    expect(registered.companyId).toBe(adminCompanyId);
    expect(registered.permissions).toEqual([]);

    await expect(page).not.toHaveURL(/\/(signup|login)$/);
    await expect(
      page.getByRole('heading', { level: 1, name: /Ícaro$/ })
    ).toBeVisible();
    // Sem cargo: nada da administração no menu.
    await expect(
      page.getByRole('button', { name: /Administração/ })
    ).toHaveCount(0);

    expect(await readSessionUserInMemory(page)).toMatchObject({
      companyId: adminCompanyId,
      permissions: [],
    });
    expect(await findUsersByEmail(admin, data.email)).toHaveLength(1);
  });

  // A empresa do seed some só durante o caso (exclusão lógica no banco dos
  // e2e) e volta no `finally`. Precisa do nome do container do Postgres e do
  // banco descartável (`temporary-*`); sem eles, o caso não roda.
  test.describe('sem a empresa do seed', () => {
    const container = process.env.E2E_PSQL_CONTAINER;
    const database = process.env.E2E_DATABASE_NAME;
    test.skip(
      !container || !database?.startsWith('temporary-'),
      'Defina E2E_PSQL_CONTAINER e E2E_DATABASE_NAME (banco temporary-*).'
    );

    function setCompanyDeletedAt(companyId: string, value: 'now()' | 'null') {
      expect(companyId).toMatch(UUID_PATTERN);
      execFileSync('docker', [
        'exec',
        container ?? '',
        'psql',
        '-U',
        'postgres',
        '-d',
        database ?? '',
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        `UPDATE companies SET "deletedAt" = ${value} WHERE id = '${companyId}'`,
      ]);
    }

    test('S2 - o register recusado com 503 mostra a mensagem do server num toast, fica no cadastro e não cria ninguém', async ({
      page,
    }) => {
      const data = newSignupData('Élida');
      createdEmails.push(data.email);
      const companyId = await readAdminCompanyId(admin);

      await fillSignupFromLogin(page, data);
      setCompanyDeletedAt(companyId, 'now()');
      try {
        const register = page.waitForResponse(isRegisterResponse);
        await page.getByRole('button', { name: 'Criar conta' }).click();

        const registerResponse = await register;
        expect(registerResponse.status()).toBe(503);
        expect(await registerResponse.json()).toMatchObject({
          message: UNAVAILABLE_MESSAGE,
        });
        await expect(page.getByText(UNAVAILABLE_MESSAGE)).toBeVisible();
        await expect(page).toHaveURL(/\/signup$/);
        await expect(page.getByLabel('E-mail')).toHaveValue(data.email);
        await expect(
          page.getByRole('button', { name: 'Criar conta' })
        ).toBeEnabled();
        expect(await readSessionUserInMemory(page)).toBeNull();
      } finally {
        setCompanyDeletedAt(companyId, 'null');
      }

      expect(await findUsersByEmail(admin, data.email)).toEqual([]);
    });
  });
});
