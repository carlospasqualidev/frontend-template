import { expect, test, type Page } from '@playwright/test';

import {
  expectCleanTraffic,
  ONE_FLUSH_WINDOW_MS,
  POSTHOG_E2E_BASE_URL,
  recordPosthog,
} from './helpers/posthog';
import { createSessionApi } from './helpers/sessionApi';

/**
 * Navegação no build de produção: cada troca de rota gera um só `$pageview`,
 * com a URL sem query. A busca da lista de usuários (`search`, a única PII
 * admitida na URL) e o preload ao passar o mouse não geram `$pageview` nem
 * chegam ao PostHog.
 */

const appOrigin = new URL(POSTHOG_E2E_BASE_URL).origin;

const SEARCH_TERM = 'termo-ficticio-7391';

function sidebarOf(page: Page) {
  return page.locator('[data-sidebar="sidebar"]');
}

async function openUsersFromSidebar(page: Page): Promise<void> {
  const administration = sidebarOf(page).getByRole('button', {
    name: /Administração/,
  });
  if ((await administration.getAttribute('aria-expanded')) !== 'true') {
    await administration.click();
  }
  await sidebarOf(page).getByRole('link', { name: 'Usuários' }).click();
}

test('ir a /users pelo menu e voltar a / gera três $pageview, um por troca de rota', async ({
  page,
  context,
}, testInfo) => {
  const api = createSessionApi({ signedIn: true });
  const recorder = await recordPosthog(context, api.handler);

  await page.goto('/');
  await expect(
    sidebarOf(page).getByRole('link', { name: 'Início' })
  ).toBeVisible();
  await openUsersFromSidebar(page);
  await expect(page).toHaveURL(/\/users/);
  await expect(page.getByText('Outra Pessoa Ficticia')).toBeVisible();
  await sidebarOf(page).getByRole('link', { name: 'Início' }).click();
  await expect(page).toHaveURL(`${appOrigin}/`);

  await expect
    .poll(() => recorder.uniqueEvents('$pageview').length, { timeout: 15_000 })
    .toBeGreaterThanOrEqual(3);
  await page.waitForTimeout(ONE_FLUSH_WINDOW_MS);
  await recorder.attachBodies(testInfo);

  const pageviews = recorder.uniqueEvents('$pageview');
  expect(pageviews.map((sent) => sent.properties.$current_url)).toEqual([
    `${appOrigin}/`,
    `${appOrigin}/users`,
    `${appOrigin}/`,
  ]);
  expect(api.unhandled).toEqual([]);
  expectCleanTraffic(recorder);
});

test('buscar na lista de usuários e passar o mouse num link não geram $pageview nem levam o termo ao PostHog', async ({
  page,
  context,
}, testInfo) => {
  const api = createSessionApi({ signedIn: true });
  const recorder = await recordPosthog(context, api.handler);

  await page.goto('/users');
  await expect(page.getByText('Outra Pessoa Ficticia')).toBeVisible();

  await page.getByRole('textbox', { name: 'Buscar' }).fill(SEARCH_TERM);
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  // Sem o termo na URL, o teste não provaria que a busca foi sanitizada.
  await expect.poll(() => page.url()).toContain(SEARCH_TERM);

  // `defaultPreload: 'intent'`: passar o mouse carrega a rota, sem navegar.
  await sidebarOf(page).getByRole('link', { name: 'Início' }).hover();
  await expect(page).toHaveURL(/\/users/);

  // Um clique que não navega, depois da busca: o `$autocapture` dele sai com a
  // URL já com o termo. Sem esse evento, nenhum corpo posterior à busca
  // existiria e a checagem do termo não provaria nada. (O título da tela é
  // `sr-only` e não é capturado; o campo de busca é.)
  const searchedAt = Date.now();
  await page.getByRole('textbox', { name: 'Buscar' }).click();
  await expect(page).toHaveURL(/\/users/);

  const autocapturedAfterSearch = (): number =>
    recorder
      .uniqueEvents('$autocapture')
      .filter(
        (sent) =>
          sent.properties.$current_url === `${appOrigin}/users` &&
          Date.parse(sent.timestamp ?? '') > searchedAt
      ).length;
  await expect
    .poll(autocapturedAfterSearch, { timeout: 15_000 })
    .toBeGreaterThanOrEqual(1);
  await page.waitForTimeout(ONE_FLUSH_WINDOW_MS);
  await recorder.attachBodies(testInfo);

  const pageviews = recorder.uniqueEvents('$pageview');
  expect(pageviews.map((sent) => sent.properties.$current_url)).toEqual([
    `${appOrigin}/users`,
  ]);
  expect(recorder.bodies.filter((body) => body.includes(SEARCH_TERM))).toEqual(
    []
  );
  expect(api.unhandled).toEqual([]);
  expectCleanTraffic(recorder);
});
