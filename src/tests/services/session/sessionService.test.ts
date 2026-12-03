import { beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '@/services/api';
import { sessionService } from '@/services/session/sessionService';

vi.mock('@/services/api', () => ({
  api: { get: vi.fn(), post: vi.fn() },
}));

const get = vi.mocked(api.get);
const post = vi.mocked(api.post);

// `user` da sessão como o backend entrega (openapi: login, register, users/me).
function makeServerUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'b6f1c7a2-0000-4000-8000-000000000001',
    name: 'Maria Silva',
    email: 'maria@example.com',
    image: null,
    companyId: 'c3d2e1f0-0000-4000-8000-000000000001',
    permissions: ['backoffice.audit.read', 'backoffice.users.read'],
    idleTimeoutMinutes: 30,
    ...overrides,
  };
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
});

describe('sessionService.signIn', () => {
  it('autentica em POST /client/session/login e devolve o usuário com permissões e inatividade', async () => {
    post.mockResolvedValue({ success: true, user: makeServerUser() });

    const response = await sessionService.signIn({
      email: 'maria@example.com',
      password: 'segredo-123',
    });

    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/client/session/login', {
      email: 'maria@example.com',
      password: 'segredo-123',
    });
    expect(response).toEqual({ success: true, user: makeServerUser() });
  });

  // Credencial errada: o 401 chega como rejeição do `api` (o toast é do
  // interceptor) e não pode virar sessão.
  it('propaga a falha do backend', async () => {
    const error = new Error('401');
    post.mockRejectedValue(error);

    await expect(
      sessionService.signIn({ email: 'maria@example.com', password: 'x' })
    ).rejects.toBe(error);
  });

  // Fronteira: resposta fora do contrato não chega ao store.
  it('rejeita resposta sem `permissions` ou sem `idleTimeoutMinutes`', async () => {
    const { permissions: _permissions, ...withoutPermissions } =
      makeServerUser();
    post.mockResolvedValueOnce({ success: true, user: withoutPermissions });
    await expect(
      sessionService.signIn({ email: 'maria@example.com', password: 'x' })
    ).rejects.toThrow();

    post.mockResolvedValueOnce({
      success: true,
      user: makeServerUser({ idleTimeoutMinutes: null }),
    });
    await expect(
      sessionService.signIn({ email: 'maria@example.com', password: 'x' })
    ).rejects.toThrow();
  });

  // Sessão antiga em cache ou server anterior ao campo: não derruba o boot.
  it('aceita o usuário sem `companyId`, sem inventar a chave', async () => {
    const { companyId: _companyId, ...withoutCompany } = makeServerUser();
    post.mockResolvedValue({ success: true, user: withoutCompany });

    const response = await sessionService.signIn({
      email: 'maria@example.com',
      password: 'x',
    });

    expect(response.user).toEqual(withoutCompany);
    expect(response.user).not.toHaveProperty('companyId');
  });

  it('rejeita `companyId` que não é texto', async () => {
    post.mockResolvedValue({
      success: true,
      user: makeServerUser({ companyId: 123 }),
    });

    await expect(
      sessionService.signIn({ email: 'maria@example.com', password: 'x' })
    ).rejects.toThrow();
  });
});

describe('sessionService.signUp', () => {
  it('cria a conta em POST /client/session/register', async () => {
    post.mockResolvedValue({ success: true, user: makeServerUser() });

    const response = await sessionService.signUp({
      name: 'Maria Silva',
      email: 'maria@example.com',
      password: 'segredo-123',
    });

    expect(post).toHaveBeenCalledWith('/client/session/register', {
      name: 'Maria Silva',
      email: 'maria@example.com',
      password: 'segredo-123',
    });
    expect(response.user.permissions).toEqual([
      'backoffice.audit.read',
      'backoffice.users.read',
    ]);
    expect(response.user.companyId).toBe(
      'c3d2e1f0-0000-4000-8000-000000000001'
    );
  });
});

describe('sessionService.signOut', () => {
  it('encerra a sessão em POST /client/session/logout', async () => {
    post.mockResolvedValue({ success: true });

    await expect(sessionService.signOut()).resolves.toEqual({
      success: true,
    });
    expect(post).toHaveBeenCalledWith('/client/session/logout');
  });
});

describe('sessionService.validate', () => {
  // `silentError: [401]`: abrir o app sem sessão não mostra toast de erro; o
  // toast do 5xx e da rede fora continua (ver `validateErrorToast.test.ts`).
  it('lê o usuário da sessão em GET /client/users/me, silenciando só o 401', async () => {
    get.mockResolvedValue({ user: makeServerUser() });

    await expect(sessionService.validate()).resolves.toEqual({
      user: makeServerUser(),
    });
    expect(get).toHaveBeenCalledWith('/client/users/me', {
      silentError: [401],
    });
  });

  // Sem cookie válido o backend responde 401: `SessionValidation` depende da
  // rejeição para mandar ao login.
  it('rejeita quando a sessão é inválida', async () => {
    get.mockRejectedValue(new Error('401'));

    await expect(sessionService.validate()).rejects.toThrow('401');
  });
});

describe('sessionService.refresh', () => {
  // Com a sessão aberta, depois de uma gravação que já teve o próprio toast:
  // nenhuma falha ganha outro (ver `useSessionStore.test.ts`).
  it('relê o usuário em GET /client/users/me, sem toast em falha nenhuma', async () => {
    get.mockResolvedValue({ user: makeServerUser() });

    await expect(sessionService.refresh()).resolves.toEqual({
      user: makeServerUser(),
    });
    expect(get).toHaveBeenCalledWith('/client/users/me', {
      silentError: true,
    });
  });

  it('rejeita a resposta fora do contrato', async () => {
    get.mockResolvedValue({ user: makeServerUser({ permissions: null }) });

    await expect(sessionService.refresh()).rejects.toThrow();
  });
});
