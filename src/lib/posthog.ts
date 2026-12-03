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
    before_send: sanitizeUrls,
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
