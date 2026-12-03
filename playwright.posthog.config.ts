import { defineConfig, devices } from '@playwright/test';

import {
  POSTHOG_E2E_API_URL,
  POSTHOG_E2E_BASE_URL,
  POSTHOG_E2E_ENVIRONMENT,
  POSTHOG_E2E_HOST,
  POSTHOG_E2E_KEY,
  POSTHOG_E2E_PORT,
  POSTHOG_E2E_PROJECT_NAME,
} from './e2e/posthog/helpers/posthog';

// Testes do PostHog contra o BUILD DE PRODUÇÃO, sem backend e sem rede real.
// Ficam separados do `playwright.config.ts` de propósito: o e2e de fluxo roda
// no Vite de desenvolvimento (`PROD` falso, SDK inerte) contra o server real;
// aqui o SDK precisa iniciar, então o app é compilado com chave e host
// fictícios e servido pelo `vite preview`. O spec intercepta o host do
// PostHog e a API com `page.route` e recusa qualquer outra requisição.
//
// Rode com `pnpm run test:e2e:posthog`. Os specs vivem em `e2e/posthog/`.
// O build vai para `node_modules/.tmp/` para não sobrescrever o `dist/`.
const outDir = 'node_modules/.tmp/posthog-e2e';

export default defineConfig({
  testDir: './e2e/posthog',
  // Artefatos próprios: cada runner apaga o diretório de saída no início.
  outputDir: './test-results-posthog',
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: process.env.CI ? [['html', { open: 'never' }], ['list']] : 'list',
  use: {
    baseURL: POSTHOG_E2E_BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  // Sem reaproveitar servidor: o que estiver na porta não é este build.
  webServer: {
    command: `pnpm exec vite build --outDir ${outDir} --emptyOutDir && pnpm exec vite preview --outDir ${outDir} --port ${POSTHOG_E2E_PORT} --strictPort`,
    env: {
      VITE_API_URL: POSTHOG_E2E_API_URL,
      VITE_PROJECT_NAME: POSTHOG_E2E_PROJECT_NAME,
      VITE_PROJECT_ENVIRONMENT: POSTHOG_E2E_ENVIRONMENT,
      VITE_POSTHOG_API_KEY: POSTHOG_E2E_KEY,
      VITE_POSTHOG_HOST: POSTHOG_E2E_HOST,
      VITE_ERROR_LOG_URL: '',
    },
    url: POSTHOG_E2E_BASE_URL,
    reuseExistingServer: false,
    timeout: 240_000,
  },
});
