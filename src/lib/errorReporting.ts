import { analyticsClient } from '@/lib/posthog';

/**
 * Reporta um erro inesperado ao PostHog como `$exception`, atribuído à pessoa
 * da sessão pelo `identify` (só o id). Valor lançado que não é `Error` vira um
 * `Error` genérico, sem mensagem: string ou objeto podem trazer dado pessoal. A
 * mensagem do `Error` sai no `before_send` (`@/lib/posthog`).
 *
 * Nunca lança: com o analytics inerte não faz nada, e a falha do próprio
 * reporte só vira um aviso no console (`console.info`), sem o erro.
 */
export function reportError(error: unknown): void {
  try {
    analyticsClient.captureException(
      error instanceof Error ? error : new Error()
    );
  } catch {
    // `info`, não `warn`: o lint do projeto só admite `info` e `error`, e a
    // falha do reporte é recuperável (a tela segue).
    console.info('Não foi possível reportar o erro ao analytics.');
  }
}
