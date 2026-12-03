import { AxiosError, AxiosHeaders } from 'axios';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import posthog, { type CaptureResult } from 'posthog-js';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { App } from '@/App';
import { RouteErrorFallback } from '@/components/global/errorFallback/routeErrorFallback';
import { useSessionStore } from '@/hooks/useSessionStore';
import { reportError } from '@/lib/errorReporting';
import { initAnalytics } from '@/lib/posthog';
import type { IUser } from '@/types/user/types';

/*
 * O posthog-js REAL (1.456.7), iniciado pelo `initAnalytics` do app, com a
 * configuração de produção (`capture_exceptions: true` e o `before_send`).
 * O que se confere é o evento depois do `before_send`, pelo `eventCaptured` do
 * SDK, o último passo antes do envio. A rede fica num `fetch` falso.
 *
 * O env precisa estar no lugar antes do `@/lib/env` ser avaliado (no import).
 */
vi.hoisted(() => {
  vi.stubEnv('PROD', true);
  vi.stubEnv('VITE_POSTHOG_API_KEY', 'phc_chave_ficticia');
  vi.stubEnv('VITE_POSTHOG_HOST', 'https://posthog.exemplo.test');
});

// Falha fora do roteador, para o `ErrorBoundary` do `App`: o `Toaster` lança
// enquanto `appCrash.error` estiver definido.
const appCrash = vi.hoisted(() => ({ error: undefined as Error | undefined }));

vi.mock('@/components/ui/sonner', () => ({
  Toaster: () => {
    if (appCrash.error) throw appCrash.error;
    return null;
  },
}));

// O roteador do app no lugar do real: o `App` monta só a raiz vazia.
vi.mock('@/routes', async () => {
  const router = await import('@tanstack/react-router');
  return {
    router: router.createRouter({
      routeTree: router.createRootRoute({ component: () => null }),
      history: router.createMemoryHistory(),
    }),
  };
});

const FAKE_NAME = 'Fulano Ficticio';
const FAKE_EMAIL = 'fulano.ficticio@exemplo.com';
const FAKE_TOKEN = 'token-secreto-ficticio-9931';
const ERROR_HEADING = /Encontramos um problema e nossa equipe foi notificada/;

const SESSION_USER: IUser = {
  id: 'user-ficticio-1',
  name: FAKE_NAME,
  email: FAKE_EMAIL,
  image: null,
  permissions: [],
  idleTimeoutMinutes: 30,
};

const sentEvents: CaptureResult[] = [];

function sentExceptions(): CaptureResult[] {
  return sentEvents.filter((event) => event.event === '$exception');
}

function onlyException(): CaptureResult {
  const exceptions = sentExceptions();
  expect(exceptions).toHaveLength(1);
  return exceptions[0] as CaptureResult;
}

/** Espera o que estiver para sair (efeitos, microtarefas) antes de contar. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

function exceptionList(event: CaptureResult): Record<string, unknown>[] {
  const list: unknown = event.properties.$exception_list;
  expect(Array.isArray(list)).toBe(true);
  return list as Record<string, unknown>[];
}

const ITEM_KEYS = new Set(['type', 'value', 'mechanism', 'stacktrace']);

const FRAME_KEYS = new Set([
  'platform',
  'filename',
  'function',
  'lineno',
  'colno',
  'in_app',
  'chunk_id',
]);

function framesOf(item: Record<string, unknown>): Record<string, unknown>[] {
  const frames: unknown = (item.stacktrace as { frames?: unknown } | undefined)
    ?.frames;
  expect(Array.isArray(frames)).toBe(true);
  return frames as Record<string, unknown>[];
}

/**
 * Nome e pilha ficam, `value` vazio; cada frame é de um script `http(s)` com
 * linha e coluna, só com os campos da pilha e sem query nem hash; mensagem,
 * nome, e-mail e token não saem em campo nenhum. No Vitest os frames reais
 * apontam para arquivos locais (`file://`, `D:/`): saem todos.
 */
function expectSanitized(event: CaptureResult, ...secrets: string[]): void {
  const serialized = JSON.stringify(event);
  for (const secret of [FAKE_NAME, FAKE_EMAIL, ...secrets]) {
    expect(serialized).not.toContain(secret);
  }

  const items = exceptionList(event);
  expect(items.length).toBeGreaterThan(0);
  for (const item of items) {
    // A causa que não é `Error` (objeto comum) vem sem pilha.
    expect(
      Object.keys(item).every((key) => ITEM_KEYS.has(key)) &&
        'type' in item &&
        'value' in item
    ).toBe(true);
    expect(item.value).toBe('');
    expect(item.type).toMatch(/^[A-Za-z_$][\w$]*$/);
    if (!('stacktrace' in item)) continue;
    for (const frame of framesOf(item)) {
      expect(Object.keys(frame).every((key) => FRAME_KEYS.has(key))).toBe(true);
      expect(frame.filename).toMatch(/^https?:\/\/[^?#]+$/);
      expect(String(frame.filename).startsWith(window.location.origin)).toBe(
        true
      );
      expect(typeof frame.lineno).toBe('number');
      expect(typeof frame.colno).toBe('number');
    }
  }
}

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 200 }))
  );
  initAnalytics();
  posthog.on('eventCaptured', (event) => {
    sentEvents.push(event as CaptureResult);
  });
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  sentEvents.length = 0;
  appCrash.error = undefined;
  // O React e o roteador escrevem no console o erro que o boundary pegou.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  useSessionStore.getState().setUser(null);
  window.history.replaceState(null, '', '/');
});

describe('reportError com o posthog-js real', () => {
  it('erro que derruba a árvore do App, com sessão: exatamente 1 $exception, na pessoa, sem mensagem, nome, e-mail nem a busca da URL', async () => {
    useSessionStore.getState().setUser(SESSION_USER);
    const search = encodeURIComponent(JSON.stringify({ search: FAKE_EMAIL }));
    window.history.replaceState(null, '', `/users?filters=${search}#lista`);
    appCrash.error = new Error(`Falha de ${FAKE_NAME} (${FAKE_EMAIL})`);

    render(<App />);

    expect(
      await screen.findByRole('heading', { name: ERROR_HEADING })
    ).toBeInTheDocument();
    await settle();

    const exception = onlyException();
    expect(exception.properties.distinct_id).toBe(SESSION_USER.id);
    expect(exception.properties.$current_url).toBe(
      `${window.location.origin}/users`
    );
    expect(exceptionList(exception)[0]?.type).toBe('Error');
    expectSanitized(exception, 'filters', 'Falha de');
  });

  // "Tentar novamente" refaz o carregamento (`router.invalidate()`) e depois
  // chama o `reset`: a tela ainda quebrada lança de novo em cada um, e cada
  // lançamento é um erro novo. O que não pode é o mesmo erro sair duas vezes.
  it('erro no render de uma rota: o RouteErrorFallback reporta 1 vez por erro, re-render não repete e um erro novo é uma exceção nova', async () => {
    useSessionStore.getState().setUser(SESSION_USER);
    const reported = vi.spyOn(posthog, 'captureException');
    const BrokenScreen = () => {
      throw new Error(`Render quebrado de ${FAKE_EMAIL}`);
    };
    const rootRoute = createRootRoute();
    const router = createRouter({
      routeTree: rootRoute.addChildren([
        createRoute({
          getParentRoute: () => rootRoute,
          path: '/',
          component: BrokenScreen,
          errorComponent: RouteErrorFallback,
        }),
      ]),
      history: createMemoryHistory(),
    });
    const queryClient = new QueryClient();
    const tree = (
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );

    const { rerender } = render(tree);
    await screen.findByRole('heading', { name: ERROR_HEADING });
    await settle();
    expect(sentExceptions()).toHaveLength(1);

    rerender(tree);
    await settle();
    expect(sentExceptions()).toHaveLength(1);

    await userEvent.click(
      screen.getByRole('button', { name: /Tentar novamente/ })
    );
    await screen.findByRole('heading', { name: ERROR_HEADING });
    await settle();

    const exceptions = sentExceptions();
    const reportedErrors = reported.mock.calls.map(([error]) => error);
    expect(exceptions.length).toBeGreaterThan(1);
    expect(exceptions).toHaveLength(reportedErrors.length);
    expect(new Set(reportedErrors).size).toBe(reportedErrors.length);
    for (const exception of exceptions) {
      expect(exception.properties.distinct_id).toBe(SESSION_USER.id);
      expectSanitized(exception, 'Render quebrado');
    }
  });

  it('a cadeia de cause sai sem mensagem, e a causa do axios não leva header, token nem corpo', async () => {
    const axiosCause = new AxiosError(
      `Request failed for ${FAKE_EMAIL}`,
      'ERR_BAD_RESPONSE',
      {
        headers: new AxiosHeaders({ Authorization: `Bearer ${FAKE_TOKEN}` }),
      },
      null,
      {
        status: 500,
        statusText: 'Internal Server Error',
        headers: {},
        config: { headers: new AxiosHeaders() },
        data: { message: `Falha de ${FAKE_NAME}`, email: FAKE_EMAIL },
      }
    );

    reportError(
      new Error(`Falha ao salvar ${FAKE_NAME}`, { cause: axiosCause })
    );
    await settle();

    const exception = onlyException();
    expect(exceptionList(exception).map((item) => item.type)).toEqual([
      'Error',
      'AxiosError',
    ]);
    expectSanitized(exception, FAKE_TOKEN, 'Bearer', 'Falha ao salvar');
  });

  it.each([
    ['string', `${FAKE_NAME} ${FAKE_EMAIL}`],
    ['objeto', { name: FAKE_NAME, email: FAKE_EMAIL }],
  ])(
    'valor lançado que não é Error (%s) sai como Error genérico, sem o valor nem as chaves dele',
    async (_kind, thrown) => {
      reportError(thrown);
      await settle();

      const exception = onlyException();
      expect(exceptionList(exception)[0]?.type).toBe('Error');
      expectSanitized(exception, '"name', '"email');
    }
  );

  // O parser de pilha do SDK lê o `stack`, que começa pela mensagem: uma linha
  // `at ...` dentro dela vira um frame com o que a pessoa escreveu, inclusive
  // uma que imita um frame de script `http(s)` com linha e coluna.
  it('mensagem multilinha com linhas "at" que trazem nome e e-mail: nada vaza', async () => {
    reportError(
      new Error(
        `Falha ao salvar\n    at ${FAKE_NAME} (${FAKE_EMAIL}:1:1)\n    at enviar (https://${FAKE_EMAIL}/perfil?email=${FAKE_EMAIL}#lista:2:3)`
      )
    );
    await settle();

    expectSanitized(onlyException(), 'Falha ao salvar', 'perfil', 'enviar');
  });

  it('erro de nome próprio, sem "Error", com URL e ?email= na mensagem: nada vaza', async () => {
    const error = new Error(
      `Pagamento recusado em https://app.exemplo.com/checkout?email=${FAKE_EMAIL}#${FAKE_NAME}`
    );
    error.name = 'PaymentDeclined';

    reportError(error);
    await settle();

    const exception = onlyException();
    expect(exceptionList(exception)[0]?.type).toBe('PaymentDeclined');
    expectSanitized(exception, 'Pagamento recusado', 'checkout', 'email=');
  });

  it('causa que é um objeto comum com o nome de uma pessoa em `name` sai como Error', async () => {
    reportError(
      new Error('falha', {
        cause: { name: FAKE_NAME, message: `contato ${FAKE_EMAIL}` },
      })
    );
    await settle();

    const exception = onlyException();
    expect(exceptionList(exception).map((item) => item.type)).not.toContain(
      FAKE_NAME
    );
    expectSanitized(exception, 'contato');
  });

  // No Vitest a pilha real aponta para arquivos locais: o `stack` é montado
  // como o do navegador, com um script da origem do app (a da página).
  it('frame real de script do app fica, sem query nem hash; o resto da linha não', async () => {
    const appScript = `${window.location.origin}/assets/index-abc.js`;
    const error = new Error('falha');
    error.stack = [
      `Error: falha de ${FAKE_EMAIL}`,
      `    at saveUser (${appScript}?email=${FAKE_EMAIL}#${FAKE_NAME}:1:2048)`,
      `    at enviar (https://outra.exemplo.com/checkout.js:5:6)`,
      `    at ${FAKE_NAME} (${FAKE_EMAIL}:3:4)`,
    ].join('\n');

    reportError(error);
    await settle();

    const exception = onlyException();
    const frames = framesOf(exceptionList(exception)[0]!);
    expect(frames).toEqual([
      expect.objectContaining({
        filename: appScript,
        function: 'saveUser',
        lineno: 1,
        colno: 2048,
      }),
    ]);
    expectSanitized(exception, 'checkout');
  });

  // Controle: o autocapture está ligado de verdade nesta configuração. O erro
  // não tratado (`window.onerror`, chamado como o navegador chama) vira 1
  // `$exception`, também sem a mensagem. Sem isso, o "1, não 2" do App e da
  // rota não provaria nada.
  it('o erro não tratado sai pelo autocapture, uma vez e sem mensagem', async () => {
    const uncaught = new Error(`Não tratado de ${FAKE_EMAIL}`);

    window.onerror?.(
      uncaught.message,
      `${window.location.origin}/assets/index.js`,
      1,
      1,
      uncaught
    );
    await settle();

    const exception = onlyException();
    expect(exceptionList(exception)[0]?.mechanism).toMatchObject({
      handled: false,
    });
    expectSanitized(exception, 'Não tratado');
  });

  it('depois do logout (reset), o erro sai anônimo, sem reidentificar', async () => {
    useSessionStore.getState().setUser(SESSION_USER);
    useSessionStore.getState().setUser(null);
    sentEvents.length = 0;

    reportError(new Error('falha sem sessão'));
    await settle();

    expect(onlyException().properties.distinct_id).not.toBe(SESSION_USER.id);
    expect(sentEvents.map((event) => event.event)).not.toContain('$identify');
  });
});
