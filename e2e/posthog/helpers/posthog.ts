import { writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

import {
  expect,
  type BrowserContext,
  type Request,
  type Route,
  type TestInfo,
} from '@playwright/test';

import { FORBIDDEN_PROPERTY_KEYS } from '../../../src/lib/analytics';

/*
 * Valores fictícios do build de produção dos specs do PostHog
 * (`playwright.posthog.config.ts`). Os hosts usam o TLD reservado `.test`: não
 * resolvem, e o spec intercepta tudo o que vai a eles.
 */
export const POSTHOG_E2E_PORT = Number(process.env.POSTHOG_E2E_PORT ?? 4174);
export const POSTHOG_E2E_BASE_URL = `http://localhost:${POSTHOG_E2E_PORT}`;
export const POSTHOG_E2E_API_URL = 'https://api.posthog-e2e.test/api';
export const POSTHOG_E2E_HOST = 'https://posthog.posthog-e2e.test';
export const POSTHOG_E2E_KEY = 'phc_chave_ficticia_e2e';
export const POSTHOG_E2E_PROJECT_NAME = 'Frontend E2E';
export const POSTHOG_E2E_ENVIRONMENT = 'E2E';

/** Um evento como o SDK o envia ao host. */
export interface SentEvent {
  uuid?: string;
  timestamp?: string;
  event: string;
  properties: Record<string, unknown>;
}

const GZIP_MAGIC_BYTES = [0x1f, 0x8b];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSentEvent(value: unknown): value is SentEvent {
  return (
    isRecord(value) &&
    typeof value.event === 'string' &&
    isRecord(value.properties)
  );
}

/**
 * O corpo cru de uma requisição do SDK, como texto JSON. O SDK escolhe o
 * formato: gzip (`compression=gzip-js`), base64 em formulário (`data=`) ou
 * JSON puro.
 */
export function decodeBody(request: Request): string {
  const buffer = request.postDataBuffer();
  if (!buffer) return '';

  const isGzip = GZIP_MAGIC_BYTES.every(
    (byte, index) => buffer.at(index) === byte
  );
  const text = (isGzip ? gunzipSync(buffer) : buffer).toString('utf8');

  if (!text.startsWith('data=')) return text;

  const base64 = new URLSearchParams(text).get('data') ?? '';
  return Buffer.from(base64, 'base64').toString('utf8');
}

/** Os eventos de um corpo já decodificado: lote (array ou `{ batch }`) ou evento único. */
export function extractEvents(bodyText: string): SentEvent[] {
  const parsed: unknown = JSON.parse(bodyText);
  const candidates = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.batch)
      ? parsed.batch
      : [parsed];

  return candidates.filter(isSentEvent);
}

/** Todas as chaves de objeto do JSON, em qualquer nível. */
export function collectKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(collectKeys);
  if (!isRecord(value)) return [];

  return Object.entries(value).flatMap(([key, nested]) => [
    key,
    ...collectKeys(nested),
  ]);
}

const appOrigin = new URL(POSTHOG_E2E_BASE_URL).origin;
const posthogOrigin = new URL(POSTHOG_E2E_HOST).origin;
const apiOrigin = new URL(POSTHOG_E2E_API_URL).origin;

// O SDK e o axios chamam outra origem: sem estes cabeçalhos o navegador
// descarta a resposta e o SDK reenviaria o lote.
const corsHeaders = {
  'access-control-allow-origin': appOrigin,
  'access-control-allow-credentials': 'true',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

// O `flush` do SDK sai a cada 3 s: esperar uma janela a mais prova que não
// chega um evento atrasado.
export const ONE_FLUSH_WINDOW_MS = 4_000;

/** Resposta da API fictícia a uma requisição do app. */
export interface ApiAnswer {
  status?: number;
  json: unknown;
}

export type ApiHandler = (request: Request) => ApiAnswer;

/** Sem sessão: a tela de login abre sem toast de erro. */
export const unauthenticatedApi: ApiHandler = () => ({
  status: 401,
  json: { message: 'Sessão não encontrada.' },
});

/** O que o navegador do teste enviou ao host fictício do PostHog. */
export interface PosthogRecorder {
  events: SentEvent[];
  bodies: string[];
  eventBodies: string[];
  undecodedBodies: string[];
  unexpectedRequests: string[];
  /** Eventos de um nome, ou todos, sem repetição por `uuid` (reenvio de lote). */
  uniqueEvents: (name?: string) => SentEvent[];
  attachBodies: (testInfo: TestInfo) => Promise<void>;
}

/**
 * Intercepta tudo o que o navegador do teste pede: o app passa, o host do
 * PostHog grava e responde, a API fictícia responde por `handleApi` e o resto
 * é recusado e anotado em `unexpectedRequests`.
 */
export async function recordPosthog(
  context: BrowserContext,
  handleApi: ApiHandler = unauthenticatedApi
): Promise<PosthogRecorder> {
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

    // Configuração remota do projeto (`/array/<chave>/config`): como o servidor
    // real, diz que o autocapture está ligado (sem o `autocapture_opt_out`
    // booleano, o SDK não o inicia) e que a cadeia de elementos vai como texto
    // (`$elements_chain`), o formato de produção.
    if (pathname.endsWith('/config')) {
      return route.fulfill({
        headers: corsHeaders,
        json: { autocapture_opt_out: false, elementsChainAsString: true },
      });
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

    if (origin === apiOrigin) {
      const { status = 200, json } = handleApi(request);
      return route.fulfill({ status, headers: corsHeaders, json });
    }

    if (origin === posthogOrigin) return answerPosthog(route);

    unexpectedRequests.push(request.url());
    return route.abort();
  });

  return {
    events,
    bodies,
    eventBodies,
    undecodedBodies,
    unexpectedRequests,
    uniqueEvents: (name) => {
      const byUuid = new Map<unknown, SentEvent>();
      for (const sent of events) {
        if (name === undefined || sent.event === name) {
          byUuid.set(sent.uuid ?? sent, sent);
        }
      }
      return [...byUuid.values()];
    },
    attachBodies: async (testInfo) => {
      await testInfo.attach('posthog-bodies.json', {
        body: JSON.stringify(
          bodies.map((body) => JSON.parse(body)),
          null,
          2
        ),
        contentType: 'application/json',
      });
    },
  };
}

/**
 * O tráfego do teste é o de produção e é limpo: houve lote de evento, nenhuma
 * chave proibida, cada lote com a chave fictícia do build, nenhum corpo ilegível
 * e nenhuma requisição fora do app, do host e da API fictícios.
 */
export function expectCleanTraffic(recorder: PosthogRecorder): void {
  // `token` fica fora da checagem: é a chave pública do projeto, que o SDK
  // grava no evento e no `/flags`, e sem ela o ingest recusa o lote.
  const forbiddenKeys = new Set<string>(
    FORBIDDEN_PROPERTY_KEYS.filter((key) => key !== 'token')
  );
  const sentForbiddenKeys = recorder.eventBodies
    .flatMap((body) => collectKeys(JSON.parse(body)))
    .filter((key) => forbiddenKeys.has(key));

  expect(recorder.eventBodies.length).toBeGreaterThan(0);
  expect(sentForbiddenKeys).toEqual([]);
  expect(
    recorder.eventBodies.map(
      (body) => (JSON.parse(body) as { api_key?: unknown }).api_key
    )
  ).toEqual(recorder.eventBodies.map(() => POSTHOG_E2E_KEY));
  expect(recorder.undecodedBodies).toEqual([]);
  expect(recorder.unexpectedRequests).toEqual([]);
}

/** Grava um JSON em `test-results-posthog/<teste>/`, para o handoff ler. */
export function writeObservation(
  testInfo: TestInfo,
  name: string,
  value: unknown
): void {
  writeFileSync(testInfo.outputPath(name), JSON.stringify(value, null, 2));
}
