import { gunzipSync } from 'node:zlib';

import type { Request } from '@playwright/test';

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
