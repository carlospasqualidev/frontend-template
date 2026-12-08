import posthog, {
  type CaptureResult,
  type PostHog,
  type Properties,
} from 'posthog-js';

import { version } from '../../package.json';

import {
  FORBIDDEN_PROPERTY_KEYS,
  type AnalyticsCapture,
  type AnalyticsGlobalProperties,
} from '@/lib/analytics';
import { env } from '@/lib/env';

/**
 * Os métodos do posthog-js que o app usa. Enquanto o analytics está inerte
 * (sem chave, sem host ou fora do build de produção), cada um não faz nada e
 * nenhuma requisição sai.
 */
export interface AnalyticsClient {
  identify: (...args: Parameters<PostHog['identify']>) => void;
  reset: (...args: Parameters<PostHog['reset']>) => void;
  capture: (...args: Parameters<PostHog['capture']>) => void;
  captureException: (...args: Parameters<PostHog['captureException']>) => void;
  register: (...args: Parameters<PostHog['register']>) => void;
  unregister: (...args: Parameters<PostHog['unregister']>) => void;
  /** Se o SDK guarda uma pessoa identificada (`$user_state`, que o `reset()` volta a anônimo). */
  isIdentified: () => boolean;
  /** O `distinct_id` que o SDK guarda agora (vazio com o SDK inerte). */
  getDistinctId: () => string;
}

/** Globais registradas no init. `company_id` e `is_internal` entram depois, com a sessão. */
export type RegisteredGlobalProperties = Pick<
  AnalyticsGlobalProperties,
  'app_platform' | 'app_name' | 'app_version'
> &
  Partial<Pick<AnalyticsGlobalProperties, 'app_environment'>>;

/** Propriedades com URL completa: saem só com origem e caminho, sem query nem hash (LGPD). */
const URL_PROPERTY_KEYS = new Set<string>([
  '$current_url',
  '$referrer',
  '$initial_current_url',
  '$initial_referrer',
  '$session_entry_url',
  '$session_entry_referrer',
]);

let initialized = false;

function stripQueryAndHash(value: unknown): unknown {
  if (typeof value !== 'string' || !URL.canParse(value)) return value;

  const url = new URL(value);
  url.search = '';
  url.hash = '';
  return url.href;
}

function sanitizeProperties(properties: Properties): Properties {
  return Object.fromEntries(
    Object.entries(properties).map(([key, value]) => [
      key,
      URL_PROPERTY_KEYS.has(key) ? stripQueryAndHash(value) : value,
    ])
  );
}

/**
 * `before_send` do PostHog: reduz as URLs do evento (em `properties`, `$set` e
 * `$set_once`) a origem e caminho. Valor que não é URL passa intacto.
 */
export function sanitizeUrls(
  event: CaptureResult | null
): CaptureResult | null {
  if (!event) return event;

  return {
    ...event,
    properties: sanitizeProperties(event.properties),
    ...(event.$set && { $set: sanitizeProperties(event.$set) }),
    ...(event.$set_once && { $set_once: sanitizeProperties(event.$set_once) }),
  };
}

/**
 * Do que o SDK monta em cada item de `$exception_list` fica só o nome do erro
 * (`type`), o `mechanism` e a pilha estruturada (`stacktrace.frames`). A
 * mensagem (`value`) pode trazer nome, e-mail ou conteúdo de formulário (LGPD):
 * sai vazia, mas o campo fica, para a ingestão que o exige.
 */
const EXCEPTION_ITEM_KEYS = new Set<string>([
  'type',
  'value',
  'mechanism',
  'stacktrace',
]);

const FRAME_KEYS = new Set<string>([
  'platform',
  'filename',
  'function',
  'lineno',
  'colno',
  'in_app',
  'chunk_id',
]);

// Nome de classe de erro (`TypeError`, `ZodError`). Outro texto (o `name` de
// um objeto comum de `cause`, por exemplo) pode ser dado pessoal.
const ERROR_TYPE_PATTERN = /^[A-Za-z_$][\w$]*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Origens de onde vêm os scripts do app: a da página e a do `base` do build
 * (`BASE_URL`, que aponta para a CDN quando os assets são servidos de fora).
 */
function appScriptOrigins(): Set<string> {
  return new Set([
    window.location.origin,
    new URL(import.meta.env.BASE_URL, window.location.href).origin,
  ]);
}

/** URL de script `http(s)` do app, só com origem e caminho (sem usuário, query nem hash). */
function scriptUrl(filename: unknown): string | undefined {
  if (typeof filename !== 'string' || !URL.canParse(filename)) return;

  const url = new URL(filename);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (!appScriptOrigins().has(url.origin)) return;
  return `${url.origin}${url.pathname}`;
}

/**
 * Frame de um script do app: URL `http(s)` das origens do app (página e
 * `BASE_URL`), com linha e coluna. O parser do SDK lê o `stack`, que começa pela mensagem: uma linha
 * `at ...` dentro dela (mensagem multilinha) ou uma URL citada nela viraria
 * um frame com o que a pessoa escreveu (no Chrome, a URL da mensagem chegou a
 * ocupar o `filename` de um frame real).
 */
function sanitizeFrame(frame: unknown): Record<string, unknown> | undefined {
  if (!isRecord(frame)) return;

  const filename = scriptUrl(frame.filename);
  if (
    !filename ||
    typeof frame.lineno !== 'number' ||
    typeof frame.colno !== 'number'
  ) {
    return;
  }

  return {
    ...Object.fromEntries(
      Object.entries(frame).filter(([key]) => FRAME_KEYS.has(key))
    ),
    filename,
  };
}

function sanitizeStacktrace(stacktrace: unknown): unknown {
  if (!isRecord(stacktrace) || !Array.isArray(stacktrace.frames)) {
    return stacktrace;
  }

  return {
    ...stacktrace,
    frames: stacktrace.frames.flatMap((frame) => sanitizeFrame(frame) ?? []),
  };
}

function stripExceptionItem(item: unknown): unknown {
  if (!isRecord(item)) return item;

  const kept = Object.fromEntries(
    Object.entries(item).filter(([key]) => EXCEPTION_ITEM_KEYS.has(key))
  );
  return {
    ...kept,
    type:
      typeof item.type === 'string' && ERROR_TYPE_PATTERN.test(item.type)
        ? item.type
        : 'Error',
    value: '',
    ...('stacktrace' in item && {
      stacktrace: sanitizeStacktrace(item.stacktrace),
    }),
  };
}

/**
 * `before_send` do PostHog, depois do `sanitizeUrls`: em cada erro de
 * `$exception_list` (o principal e a cadeia de `cause`), esvazia a mensagem,
 * troca por `Error` o nome que não é de classe e deixa só os frames de script
 * `http(s)`, tanto no `captureException` explícito quanto no automático
 * (`capture_exceptions`).
 */
export function stripExceptionMessages(
  event: CaptureResult | null
): CaptureResult | null {
  const exceptionList: unknown = event?.properties.$exception_list;
  if (!event || !Array.isArray(exceptionList)) return event;

  return {
    ...event,
    properties: {
      ...event.properties,
      $exception_list: exceptionList.map(stripExceptionItem),
    },
  };
}

/** Globais da plataforma, registradas no init e de novo depois de cada `reset()`. */
export function buildGlobalProperties(): RegisteredGlobalProperties {
  return {
    ...(env.VITE_PROJECT_ENVIRONMENT
      ? { app_environment: env.VITE_PROJECT_ENVIRONMENT }
      : {}),
    app_platform: 'web',
    app_name: env.VITE_PROJECT_NAME,
    app_version: version,
  };
}

/**
 * Inicia o PostHog uma vez, fora do React (o StrictMode não duplica). Só em
 * build de produção e com `VITE_POSTHOG_API_KEY` e `VITE_POSTHOG_HOST`
 * definidas; sem isso, o `analyticsClient` segue inerte.
 */
export function initAnalytics(): void {
  const apiKey = env.VITE_POSTHOG_API_KEY;
  const apiHost = env.VITE_POSTHOG_HOST;

  if (initialized || !import.meta.env.PROD || !apiKey || !apiHost) return;

  initialized = true;
  posthog.init(apiKey, {
    api_host: apiHost,
    capture_pageview: 'history_change',
    // Só o erro não tratado (`window.onerror`) e a promessa rejeitada sem
    // `catch`. O erro pego por um ErrorBoundary ou pelo roteador não chega
    // aqui: quem o pega chama `reportError` (`@/lib/errorReporting`).
    capture_exceptions: true,
    person_profiles: 'identified_only',
    disable_session_recording: true,
    mask_all_text: true,
    mask_all_element_attributes: true,
    // Sem `token`: nas properties ele é a chave pública do projeto, gravada
    // pelo próprio SDK (que sobrescreve qualquer `token` do evento); sem ela o
    // ingest recusa o evento. O `AnalyticsCapture` continua recusando `token`
    // vindo do chamador.
    property_denylist: FORBIDDEN_PROPERTY_KEYS.filter((key) => key !== 'token'),
    before_send: [sanitizeUrls, stripExceptionMessages],
    // As globais entram antes do primeiro evento (o `$pageview` da carga).
    loaded: (instance) => instance.register(buildGlobalProperties()),
  });
}

/** Instância do PostHog para o app; inerte enquanto `initAnalytics` não iniciou o SDK. */
export const analyticsClient: AnalyticsClient = {
  identify: (...args) => {
    if (initialized) posthog.identify(...args);
  },
  reset: (...args) => {
    if (initialized) posthog.reset(...args);
  },
  capture: (...args) => {
    if (initialized) posthog.capture(...args);
  },
  captureException: (...args) => {
    if (initialized) posthog.captureException(...args);
  },
  register: (...args) => {
    if (initialized) posthog.register(...args);
  },
  unregister: (...args) => {
    if (initialized) posthog.unregister(...args);
  },
  isIdentified: () =>
    initialized && posthog.get_property('$user_state') === 'identified',
  getDistinctId: () => (initialized ? posthog.get_distinct_id() : ''),
};

/**
 * Captura de evento de produto, amarrada ao vocabulário de `@/lib/analytics`.
 * `app_environment` e `company_id` vazios saem omitidos, nunca como `''`.
 */
export const captureAnalyticsEvent: AnalyticsCapture = (event, properties) => {
  const { app_environment, company_id, ...eventProperties } = properties;
  analyticsClient.capture(event, {
    ...eventProperties,
    ...(app_environment ? { app_environment } : {}),
    ...(company_id ? { company_id } : {}),
  });
};
