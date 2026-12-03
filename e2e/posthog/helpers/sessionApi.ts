import type { ApiHandler } from './posthog';

/*
 * API fictícia mínima para abrir o app logado: só o que a sessão e a lista de
 * usuários leem (`src/services/session/types.ts`, `src/services/users/types.ts`).
 * A permissão `backoffice.users.read` mostra o menu "Usuários" e basta para a
 * home; qualquer outra chamada cai em `unhandled` e o teste a confere vazia.
 */

export const E2E_SESSION_USER = {
  id: 'user-ficticio-1',
  name: 'Pessoa Ficticia',
  email: 'pessoa.ficticia@exemplo.com',
  image: null,
  companyId: 'company-ficticia-1',
  permissions: ['backoffice.users.read'],
  idleTimeoutMinutes: 30,
};

const LISTED_USER = {
  id: 'user-ficticio-2',
  name: 'Outra Pessoa Ficticia',
  email: 'outra.pessoa@exemplo.com',
  image: null,
  phone: null,
  isActive: true,
  idleTimeoutMinutes: null,
  lastLoginAt: null,
  roles: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

export interface SessionApi {
  handler: ApiHandler;
  /** `MÉTODO caminho` das chamadas que a API fictícia não conhece. */
  unhandled: string[];
}

/** Login, cadastro e sair com sucesso; `GET /client/users/me` segue a sessão. */
export function createSessionApi(options: { signedIn: boolean }): SessionApi {
  let signedIn = options.signedIn;
  const unhandled: string[] = [];

  const handler: ApiHandler = (request) => {
    const path = new URL(request.url()).pathname.replace(/^\/api/, '');
    const route = `${request.method()} ${path}`;

    switch (route) {
      case 'GET /client/users/me':
        return signedIn
          ? { json: { user: E2E_SESSION_USER } }
          : { status: 401, json: { message: 'Sessão não encontrada.' } };
      case 'POST /client/session/login':
      case 'POST /client/session/register':
        signedIn = true;
        return { json: { success: true, user: E2E_SESSION_USER } };
      case 'POST /client/session/logout':
        signedIn = false;
        return { json: { success: true } };
      case 'GET /client/users':
        return { json: { users: [LISTED_USER], count: 1 } };
      default:
        unhandled.push(route);
        return { status: 404, json: { message: 'Rota não encontrada.' } };
    }
  };

  return { handler, unhandled };
}
