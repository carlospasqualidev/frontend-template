import type {
  AnalyticsEventName,
  AnalyticsGlobalProperties,
} from '@/lib/analytics';
import {
  analyticsClient,
  buildGlobalProperties,
  captureAnalyticsEvent,
} from '@/lib/posthog';
import type { IUser } from '@/types/user/types';

const INTERNAL_EMAIL_DOMAIN = '@adasoftwarehouse.com';

type AnalyticsUserProperties = Pick<
  AnalyticsGlobalProperties,
  'is_internal' | 'company_id'
>;

/** Só `is_internal` e `company_id`: nome e e-mail nunca vão ao analytics (LGPD). */
function buildUserProperties(user: IUser): AnalyticsUserProperties {
  return {
    is_internal: user.email.toLowerCase().endsWith(INTERNAL_EMAIL_DOMAIN),
    ...(user.companyId ? { company_id: user.companyId } : {}),
  };
}

/**
 * Identifica a pessoa pelo `user.id` opaco e registra `is_internal` e
 * `company_id` como globais, para os eventos seguintes (ex.: `$pageview`).
 * Sem empresa, tira um `company_id` que tenha ficado registrado.
 *
 * Se o SDK ainda guarda outra pessoa identificada (sessão antiga que expirou),
 * reseta antes: o `identify` do SDK sobre uma pessoa já identificada só troca o
 * `distinct_id`, sem `$identify`, e misturaria as duas. Com o mesmo id não
 * reseta; anônimo, o `$identify` sai com o `$anon_distinct_id`.
 */
export function identifyAnalyticsUser(user: IUser): void {
  if (
    analyticsClient.isIdentified() &&
    analyticsClient.getDistinctId() !== user.id
  ) {
    resetAnalyticsUser();
  }
  const userProperties = buildUserProperties(user);
  analyticsClient.identify(user.id, userProperties);
  analyticsClient.register(userProperties);
  if (!userProperties.company_id) {
    analyticsClient.unregister('company_id');
  }
}

/**
 * Libera a identidade e registra de novo as globais do init, que o `reset()`
 * apaga. Reseta sempre que o SDK guarda uma pessoa identificada, inclusive a
 * de uma sessão que expirou com o app fechado. Já anônimo, não reseta: o
 * reset trocaria o id anônimo e descolaria o `$pageview` pré-login do
 * `identify` seguinte.
 */
export function resetAnalyticsUser(): void {
  if (!analyticsClient.isIdentified()) return;
  analyticsClient.reset();
  analyticsClient.register(buildGlobalProperties());
}

/** Evento de usuário: globais da plataforma, `is_internal` e `company_id` opcional. */
export function captureUserEvent(event: AnalyticsEventName, user: IUser): void {
  const { app_environment = '', ...globalProperties } = buildGlobalProperties();
  captureAnalyticsEvent(event, {
    ...globalProperties,
    app_environment,
    ...buildUserProperties(user),
  });
}
