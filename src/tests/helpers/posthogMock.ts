import { vi } from 'vitest';

import type * as Posthog from '@/lib/posthog';

/** Globais fixas devolvidas pelo `buildGlobalProperties` do mock. */
export const MOCK_GLOBAL_PROPERTIES = {
  app_environment: 'Test',
  app_platform: 'web',
  app_name: 'Frontend',
  app_version: '1.0.0',
} as const;

/**
 * Fábrica do mock de `@/lib/posthog`, sem SDK nem rede:
 * `vi.mock('@/lib/posthog', async () => (await import('@/tests/helpers/posthogMock')).createPosthogMock())`.
 */
export function createPosthogMock(): Pick<
  typeof Posthog,
  'analyticsClient' | 'buildGlobalProperties' | 'captureAnalyticsEvent'
> {
  return {
    analyticsClient: {
      identify: vi.fn(),
      reset: vi.fn(),
      capture: vi.fn(),
      captureException: vi.fn(),
      register: vi.fn(),
      unregister: vi.fn(),
      // Identificado por padrão: o caso em que o reset precisa acontecer.
      isIdentified: vi.fn(() => true),
      getDistinctId: vi.fn(() => 'previous-distinct-id'),
    },
    buildGlobalProperties: vi.fn(() => ({ ...MOCK_GLOBAL_PROPERTIES })),
    captureAnalyticsEvent: vi.fn(),
  };
}
