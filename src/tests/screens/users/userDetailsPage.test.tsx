import { AxiosError, AxiosHeaders } from 'axios';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useBreadcrumbExtra } from '@/hooks/useBreadcrumbExtra';
import { useSessionStore } from '@/hooks/useSessionStore';
import { reportError } from '@/lib/errorReporting';
import { UserDetailsPage } from '@/screens/users/details';
import { UNEXPECTED_USER_ERROR_MESSAGE } from '@/screens/users/utils/userMutations';
import { fetchEntityAuditLogs } from '@/services/audit/auditApi';
import {
  fetchPermissionCatalog,
  fetchRoleDetail,
} from '@/services/roles/roleDetailApi';
import { searchRoleOptions } from '@/services/roles/roleListApi';
import { roleKeys } from '@/services/roles/queryKeys';
import { userKeys } from '@/services/users/queryKeys';
import {
  fetchUser,
  type UserDetailResponse,
} from '@/services/users/userDetailApi';
import {
  deleteUser,
  setUserActive,
  updateUser,
} from '@/services/users/userFormApi';
import { setUserRoles } from '@/services/users/userRolesApi';
import { makeCompanyUser } from '@/tests/factories/companyUser';
import { makeRole } from '@/tests/factories/role';
import {
  makeTestQueryClient,
  renderRoutes,
} from '@/tests/helpers/renderRoutes';
import type { IUser } from '@/types/user/types';

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

vi.mock('@/lib/errorReporting', () => ({ reportError: vi.fn() }));

// A trilha é do `Layout`; aqui só o que a tela entrega a ela.
vi.mock('@/hooks/useBreadcrumbExtra', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/hooks/useBreadcrumbExtra')>();
  return { ...actual, useBreadcrumbExtra: vi.fn(actual.useBreadcrumbExtra) };
});

vi.mock('@/services/users/userDetailApi', () => ({ fetchUser: vi.fn() }));

// Mocka só o transporte; a leitura dos `issues` é a real.
vi.mock('@/services/users/userFormApi', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/services/users/userFormApi')>();
  return {
    ...actual,
    updateUser: vi.fn(),
    setUserActive: vi.fn(),
    deleteUser: vi.fn(),
  };
});

vi.mock('@/services/roles/roleListApi', () => ({
  searchRoleOptions: vi.fn(),
}));

vi.mock('@/services/roles/roleDetailApi', () => ({
  fetchRoleDetail: vi.fn(),
  fetchPermissionCatalog: vi.fn(),
}));

vi.mock('@/services/users/userRolesApi', () => ({
  setUserRoles: vi.fn(),
}));

vi.mock('@/services/audit/auditApi', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/services/audit/auditApi')>();
  return { ...actual, fetchEntityAuditLogs: vi.fn() };
});

const ALL_PERMISSIONS = [
  'backoffice.users.read',
  'backoffice.users.update',
  'backoffice.users.delete',
  'backoffice.roles.read',
  'backoffice.audit.read',
];

function signIn(permissions: string[]) {
  const user: IUser = {
    id: 'u_admin',
    name: 'Maria Silva',
    email: 'maria@example.com',
    image: null,
    permissions,
    idleTimeoutMinutes: 20,
  };
  useSessionStore.setState({ user });
}

const SUPORTE = { id: 'role-suporte', name: 'Suporte' };
const AUDITORIA = { id: 'role-auditoria', name: 'Auditoria' };
const FINANCEIRO = { id: 'role-financeiro', name: 'Financeiro' };

const CAMILA = makeCompanyUser({
  id: 'u-camila',
  name: 'Camila Oliveira',
  email: 'camila@example.com',
  phone: null,
  idleTimeoutMinutes: 30,
  roles: [SUPORTE],
});

const CATALOG = {
  modules: [
    {
      module: 'backoffice',
      moduleLabel: 'Backoffice',
      groups: [
        {
          groupLabel: 'Usuários',
          permissions: [
            {
              id: 'p-users-read',
              name: 'backoffice.users.read',
              action: 'read',
              label: 'Visualizar usuários',
            },
            {
              id: 'p-users-update',
              name: 'backoffice.users.update',
              action: 'update',
              label: 'Editar usuário',
            },
          ],
        },
        {
          groupLabel: 'Auditoria',
          permissions: [
            {
              id: 'p-audit-read',
              name: 'backoffice.audit.read',
              action: 'read',
              label: 'Visualizar trilha de auditoria',
            },
          ],
        },
      ],
    },
  ],
};

function roleDetail(id: string) {
  const isSupport = id === SUPORTE.id;
  return makeRole({
    id,
    name:
      [SUPORTE, AUDITORIA, FINANCEIRO].find((role) => role.id === id)?.name ??
      '',
    description: null,
    permissions: isSupport
      ? [
          { id: 'p-users-read', name: 'backoffice.users.read' },
          { id: 'p-users-update', name: 'backoffice.users.update' },
        ]
      : [{ id: 'p-audit-read', name: 'backoffice.audit.read' }],
  });
}

let queryClient: ReturnType<typeof makeTestQueryClient>;

// O que a tela de cargos deixou no cache: os usuários de um cargo (o ponto de
// partida do `PUT` do conjunto completo) e uma página da listagem (as
// contagens).
const CACHED_MEMBERS = roleKeys.members(AUDITORIA.id);
const CACHED_ROLE_LIST = roleKeys.list({ page: 0, pageSize: 10 });

function seedRolesScreenCache() {
  queryClient.setQueryData(CACHED_MEMBERS, { users: [], count: 0 });
  queryClient.setQueryData(CACHED_ROLE_LIST, { roles: [], count: 0 });
}

function isInvalidated(queryKey: readonly unknown[]): boolean | undefined {
  return queryClient.getQueryState(queryKey)?.isInvalidated;
}

function renderDetail(search = '') {
  return renderRoutes({
    queryClient,
    initialUrl: `/users/u-camila${search}`,
    routes: [
      { path: '/users', component: () => <p>Lista de usuários</p> },
      {
        path: '/users/$userId',
        component: UserDetailsPage,
        validateSearch: (value) => ({ tab: value.tab }),
      },
    ],
  });
}

function axiosFailure(status: number, data: unknown): AxiosError {
  const config = { headers: new AxiosHeaders() };
  return new AxiosError(
    'Falha',
    AxiosError.ERR_BAD_REQUEST,
    config,
    undefined,
    {
      data,
      status,
      statusText: '',
      headers: {},
      config,
    }
  );
}

beforeEach(() => {
  queryClient = makeTestQueryClient();
  signIn(ALL_PERMISSIONS);
  vi.mocked(fetchUser).mockReset().mockResolvedValue({ user: CAMILA });
  // Sem termo, a primeira página (sem o Financeiro); com termo, o que casa.
  vi.mocked(searchRoleOptions)
    .mockReset()
    .mockImplementation(async (search) =>
      (search === ''
        ? [AUDITORIA, SUPORTE]
        : [AUDITORIA, FINANCEIRO, SUPORTE].filter((role) =>
            role.name.toLowerCase().includes(search.toLowerCase())
          )
      ).map((role) => ({ ...role, description: null, isSystem: false }))
    );
  vi.mocked(fetchRoleDetail)
    .mockReset()
    .mockImplementation(async (id) => roleDetail(id));
  vi.mocked(fetchPermissionCatalog).mockReset().mockResolvedValue(CATALOG);
  vi.mocked(fetchEntityAuditLogs)
    .mockReset()
    .mockResolvedValue({ logs: [], count: 0 });
  vi.mocked(updateUser).mockReset();
  vi.mocked(setUserRoles).mockReset();
  vi.mocked(setUserActive).mockReset();
  vi.mocked(deleteUser).mockReset();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(reportError).mockClear();
});

afterEach(() => {
  queryClient.clear();
  useSessionStore.setState({ user: null });
});

describe('UserDetailsPage — leitura', () => {
  it('abre o cadastro real, já editável, com a situação da conta', async () => {
    renderDetail();

    expect(await screen.findByLabelText('Nome')).toHaveValue('Camila Oliveira');
    expect(screen.getByLabelText('E-mail')).toHaveValue('camila@example.com');
    expect(screen.getByLabelText('E-mail')).toHaveAttribute('readonly');
    expect(screen.getByLabelText('Tempo de inatividade (min)')).toHaveValue(
      '30'
    );
    expect(screen.getByText('Ativo')).toBeInTheDocument();
    expect(screen.getByText('u-camila')).toBeInTheDocument();
    expect(fetchUser).toHaveBeenCalledWith('u-camila');

    const tabs = screen.getAllByRole('tab').map((tab) => tab.textContent);
    expect(tabs).toEqual(['Visão geral', 'Atividade', 'Cargos', 'Sessões']);
    // Sem mudança: só "Excluir" no topo.
    expect(
      screen.getByRole('button', { name: 'Excluir usuário' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Salvar alterações' })
    ).not.toBeInTheDocument();
  });

  it('entrega o nome do usuário à trilha e mantém o h1 estático', async () => {
    renderDetail();

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Detalhes do usuário',
      })
    ).toBeInTheDocument();
    // Carregando: trilha estática.
    expect(useBreadcrumbExtra).toHaveBeenLastCalledWith(null);

    await screen.findByLabelText('Nome');
    expect(useBreadcrumbExtra).toHaveBeenLastCalledWith({
      title: 'Camila Oliveira',
      pathname: '/users/u-camila',
    });
    expect(
      screen.getByRole('heading', { level: 1, name: 'Detalhes do usuário' })
    ).toBeInTheDocument();
  });

  it('mostra "não encontrado" no 404, com o link de volta', async () => {
    vi.mocked(fetchUser).mockRejectedValue(
      axiosFailure(404, { message: 'Usuário não existe na base de dados.' })
    );
    renderDetail();

    expect(
      await screen.findByText('Usuário não encontrado')
    ).toBeInTheDocument();
    expect(useBreadcrumbExtra).toHaveBeenLastCalledWith(null);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Detalhes do usuário' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Voltar para a lista' })
    ).toHaveAttribute('href', '/users');
  });

  it('a aba "Atividade" lê a linha do tempo pelo id real', async () => {
    renderDetail('?tab=activity');

    await waitFor(() =>
      expect(fetchEntityAuditLogs).toHaveBeenCalledWith(
        expect.objectContaining({ entity: 'User', entityId: 'u-camila' })
      )
    );
  });
});

describe('UserDetailsPage — edição', () => {
  it('grava só o campo alterado e volta a pristine', async () => {
    const user = userEvent.setup();
    vi.mocked(updateUser).mockResolvedValue({
      message: 'Usuário atualizado.',
      user: { ...CAMILA, phone: '(48) 99999-9999' },
    });
    renderDetail();

    await user.type(
      await screen.findByLabelText('Telefone'),
      '(48) 99999-9999'
    );
    expect(
      screen.queryByRole('button', { name: 'Excluir usuário' })
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    await waitFor(() =>
      expect(updateUser).toHaveBeenCalledWith('u-camila', {
        phone: '(48) 99999-9999',
      })
    );
    expect(setUserRoles).not.toHaveBeenCalled();
    expect(
      await screen.findByRole('button', { name: 'Excluir usuário' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Salvar alterações' })
    ).not.toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('esvaziar o tempo de inatividade volta a herdar o da empresa (null)', async () => {
    const user = userEvent.setup();
    vi.mocked(updateUser).mockResolvedValue({
      message: 'Usuário atualizado.',
      user: { ...CAMILA, idleTimeoutMinutes: null },
    });
    renderDetail();

    await user.clear(
      await screen.findByLabelText('Tempo de inatividade (min)')
    );
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    await waitFor(() =>
      expect(updateUser).toHaveBeenCalledWith('u-camila', {
        idleTimeoutMinutes: null,
      })
    );
  });

  // A aba "Usuários" de um cargo mostra o nome, o e-mail e o status de cada
  // pessoa: gravar o cadastro relê os usuários dos cargos, e as contagens da
  // listagem de cargos (que não mudam) ficam como estão.
  it('gravar o cadastro relê os usuários dos cargos, não as contagens', async () => {
    const user = userEvent.setup();
    vi.mocked(updateUser).mockResolvedValue({
      message: 'Usuário atualizado.',
      user: { ...CAMILA, name: 'Camila Souza' },
    });
    seedRolesScreenCache();
    renderDetail();

    const name = await screen.findByLabelText('Nome');
    await user.clear(name);
    await user.type(name, 'Camila Souza');
    expect(isInvalidated(CACHED_MEMBERS)).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    await waitFor(() => expect(isInvalidated(CACHED_MEMBERS)).toBe(true));
    expect(isInvalidated(CACHED_ROLE_LIST)).toBe(false);
  });

  it('"Descartar" volta ao cadastro gravado', async () => {
    const user = userEvent.setup();
    renderDetail();

    const name = await screen.findByLabelText('Nome');
    await user.clear(name);
    await user.type(name, 'Outro Nome');
    await user.click(screen.getByRole('button', { name: 'Descartar' }));

    expect(name).toHaveValue('Camila Oliveira');
    expect(updateUser).not.toHaveBeenCalled();
  });

  // A resposta 200 fora do contrato (o `.parse` recusa) chega como falha que
  // não é HTTP, mas o servidor gravou. O formulário adota o usuário relido:
  // "Descartar" volta a ele, e o próximo "Salvar" não reenvia o nome antigo.
  it('na falha que não é HTTP, adota o usuário relido e deixa a troca de cargos pendente', async () => {
    const user = userEvent.setup();
    const saved = { ...CAMILA, name: 'Camila Souza' };
    const contractError = new Error('Resposta fora do contrato.');
    vi.mocked(fetchUser)
      .mockResolvedValueOnce({ user: CAMILA })
      .mockResolvedValue({ user: saved });
    vi.mocked(updateUser)
      .mockRejectedValueOnce(contractError)
      .mockResolvedValue({
        message: 'Usuário atualizado.',
        user: { ...saved, phone: '(48) 99999-9999' },
      });
    renderDetail();

    const name = await screen.findByLabelText('Nome');
    await user.clear(name);
    await user.type(name, 'Camila Souza');
    await user.click(screen.getByRole('tab', { name: 'Cargos' }));
    await user.click(await screen.findByLabelText('Cargos do usuário'));
    await user.click(
      await screen.findByRole('checkbox', { name: 'Auditoria' })
    );
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    await waitFor(() => expect(fetchUser).toHaveBeenCalledTimes(2));
    expect(toast.error).toHaveBeenCalledWith(UNEXPECTED_USER_ERROR_MESSAGE, {
      id: 'errorToastId',
    });
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(contractError);
    expect(setUserRoles).not.toHaveBeenCalled();

    // A troca de cargos não foi gravada: continua pendente. "Descartar"
    // desfaz só ela e volta ao cadastro relido.
    await user.click(await screen.findByRole('button', { name: 'Descartar' }));
    expect(screen.getByLabelText('Cargos do usuário')).not.toHaveTextContent(
      'Auditoria'
    );
    await user.click(screen.getByRole('tab', { name: 'Visão geral' }));
    expect(await screen.findByLabelText('Nome')).toHaveValue('Camila Souza');
    expect(
      screen.getByRole('button', { name: 'Excluir usuário' })
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText('Telefone'), '(48) 99999-9999');
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));
    await waitFor(() => expect(updateUser).toHaveBeenCalledTimes(2));
    expect(updateUser).toHaveBeenLastCalledWith('u-camila', {
      phone: '(48) 99999-9999',
    });
  });

  it('na falha que não é HTTP, se a releitura falhar, a alteração continua pendente', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchUser)
      .mockResolvedValueOnce({ user: CAMILA })
      .mockRejectedValue(axiosFailure(503, { message: 'Indisponível.' }));
    vi.mocked(updateUser).mockRejectedValue(
      new Error('Resposta fora do contrato.')
    );
    renderDetail();

    const name = await screen.findByLabelText('Nome');
    await user.clear(name);
    await user.type(name, 'Camila Souza');
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    await waitFor(() =>
      expect(
        queryClient.getQueryState(userKeys.detail('u-camila'))?.status
      ).toBe('error')
    );
    expect(
      screen.queryByText('Não foi possível carregar o usuário')
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText('Nome')).toHaveValue('Camila Souza');
    await user.click(screen.getByRole('button', { name: 'Descartar' }));
    expect(screen.getByLabelText('Nome')).toHaveValue('Camila Oliveira');
  });

  // A releitura falha e o formulário fica com a edição; depois, o "Bloquear"
  // põe no cache o usuário com o nome que o servidor gravou. O formulário
  // passa a partir dele: "Descartar" volta a ele, e o próximo "Salvar" não
  // regrava o nome antigo.
  it('com a releitura em falha, o usuário do "Bloquear" vira o ponto de partida', async () => {
    const user = userEvent.setup();
    const saved = { ...CAMILA, name: 'Camila Souza' };
    vi.mocked(fetchUser)
      .mockResolvedValueOnce({ user: CAMILA })
      .mockRejectedValue(axiosFailure(503, { message: 'Indisponível.' }));
    vi.mocked(updateUser)
      .mockRejectedValueOnce(new Error('Resposta fora do contrato.'))
      .mockResolvedValue({
        message: 'Usuário atualizado.',
        user: { ...saved, isActive: false, phone: '(48) 99999-9999' },
      });
    vi.mocked(setUserActive).mockResolvedValue({
      message: 'Usuário atualizado.',
      user: { ...saved, isActive: false },
    });
    renderDetail();

    const name = await screen.findByLabelText('Nome');
    await user.clear(name);
    await user.type(name, 'Camila Souza');
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));
    await waitFor(() =>
      expect(
        queryClient.getQueryState(userKeys.detail('u-camila'))?.status
      ).toBe('error')
    );

    await user.click(screen.getByRole('button', { name: 'Bloquear' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Bloquear' }));
    expect(
      await screen.findByRole('button', { name: 'Desbloquear' })
    ).toBeInTheDocument();

    // O nome da tela já é o que o servidor tem: nada pendente.
    expect(
      await screen.findByRole('button', { name: 'Excluir usuário' })
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText('Telefone'), '(48) 3333-3333');
    await user.click(screen.getByRole('button', { name: 'Descartar' }));
    expect(screen.getByLabelText('Nome')).toHaveValue('Camila Souza');
    expect(screen.getByLabelText('Telefone')).toHaveValue('');

    await user.type(screen.getByLabelText('Telefone'), '(48) 99999-9999');
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));
    await waitFor(() => expect(updateUser).toHaveBeenCalledTimes(2));
    expect(updateUser).toHaveBeenLastCalledWith('u-camila', {
      phone: '(48) 99999-9999',
    });
  });

  // Enquanto a releitura corre, a pessoa continua editando. O relido traz o
  // nome gravado e os cargos que outro administrador deu: o formulário passa
  // a partir dele, o telefone digitado continua pendente e os cargos, que a
  // pessoa não mexeu, não viram troca.
  it('na falha que não é HTTP, o que é digitado durante a releitura continua pendente', async () => {
    const user = userEvent.setup();
    const reread = {
      ...CAMILA,
      name: 'Camila Souza',
      roles: [AUDITORIA, SUPORTE],
    };
    let finishReread: (response: UserDetailResponse) => void = () => {};
    vi.mocked(fetchUser)
      .mockResolvedValueOnce({ user: CAMILA })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishReread = resolve;
          })
      )
      .mockResolvedValue({ user: reread });
    vi.mocked(updateUser)
      .mockRejectedValueOnce(new Error('Resposta fora do contrato.'))
      .mockResolvedValue({
        message: 'Usuário atualizado.',
        user: { ...reread, phone: '(48) 99999-9999' },
      });
    renderDetail();

    const name = await screen.findByLabelText('Nome');
    await user.clear(name);
    await user.type(name, 'Camila Souza');
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));
    await waitFor(() => expect(fetchUser).toHaveBeenCalledTimes(2));

    await user.type(screen.getByLabelText('Telefone'), '(48) 99999-9999');
    await act(async () => finishReread({ user: reread }));

    await user.click(screen.getByRole('tab', { name: 'Cargos' }));
    expect(await screen.findByLabelText('Cargos do usuário')).toHaveTextContent(
      'Auditoria'
    );
    await user.click(screen.getByRole('tab', { name: 'Visão geral' }));
    expect(await screen.findByLabelText('Telefone')).toHaveValue(
      '(48) 99999-9999'
    );
    expect(screen.getByLabelText('Nome')).toHaveValue('Camila Souza');

    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));
    await waitFor(() => expect(updateUser).toHaveBeenCalledTimes(2));
    expect(updateUser).toHaveBeenLastCalledWith('u-camila', {
      phone: '(48) 99999-9999',
    });
    expect(setUserRoles).not.toHaveBeenCalled();
  });

  it('marca o campo que o servidor recusou, sem toast', async () => {
    const user = userEvent.setup();
    const message = 'O nome deve ter no máximo 120 caracteres.';
    vi.mocked(updateUser).mockRejectedValue(
      axiosFailure(400, {
        message: `name: ${message}`,
        issues: [{ path: 'name', message }],
      })
    );
    renderDetail();

    await user.type(await screen.findByLabelText('Nome'), ' Souza');
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByLabelText('Nome')).toHaveAttribute(
      'aria-invalid',
      'true'
    );
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe('UserDetailsPage — aba "Cargos"', () => {
  it('mostra os cargos e as permissões de cada um, com o rótulo do catálogo', async () => {
    renderDetail('?tab=roles');

    expect(await screen.findByLabelText('Cargos do usuário')).toHaveTextContent(
      'Suporte'
    );
    const permissions = (
      await screen.findByRole('heading', { name: 'Suporte' })
    ).closest('section');
    if (!permissions) throw new Error('Seção do cargo ausente.');
    expect(
      await within(permissions).findByText('Visualizar usuários')
    ).toBeInTheDocument();
    expect(within(permissions).getByText('Editar usuário')).toBeInTheDocument();
    expect(within(permissions).getByText('Usuários')).toBeInTheDocument();
  });

  it('troca os cargos pelo "Salvar alterações", sem mexer no cadastro', async () => {
    const user = userEvent.setup();
    vi.mocked(setUserRoles).mockResolvedValue({
      message: 'Cargos do usuário atualizados.',
      user: { ...CAMILA, roles: [AUDITORIA, SUPORTE] },
    });
    renderDetail('?tab=roles');

    await user.click(await screen.findByLabelText('Cargos do usuário'));
    await user.click(
      await screen.findByRole('checkbox', { name: 'Auditoria' })
    );
    await user.keyboard('{Escape}');

    // A prévia mostra as permissões do cargo novo antes de salvar.
    expect(
      await screen.findByText('Visualizar trilha de auditoria')
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    await waitFor(() =>
      expect(setUserRoles).toHaveBeenCalledWith('u-camila', [
        'role-suporte',
        'role-auditoria',
      ])
    );
    expect(updateUser).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Salvar alterações' })
      ).not.toBeInTheDocument()
    );
  });

  // A tela de cargos grava o conjunto completo dos usuários de um cargo: com a
  // lista velha no cache, o `PUT` dela desfaria a troca feita aqui.
  it('trocar os cargos relê o cache dos cargos: usuários de cada um e contagens', async () => {
    const user = userEvent.setup();
    vi.mocked(setUserRoles).mockResolvedValue({
      message: 'Cargos do usuário atualizados.',
      user: { ...CAMILA, roles: [AUDITORIA, SUPORTE] },
    });
    seedRolesScreenCache();
    renderDetail('?tab=roles');

    await user.click(await screen.findByLabelText('Cargos do usuário'));
    await user.click(
      await screen.findByRole('checkbox', { name: 'Auditoria' })
    );
    await user.keyboard('{Escape}');
    expect(isInvalidated(CACHED_MEMBERS)).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    await waitFor(() => expect(isInvalidated(CACHED_MEMBERS)).toBe(true));
    expect(isInvalidated(CACHED_ROLE_LIST)).toBe(true);
  });

  // Empresa com mais cargos que uma página: o cargo que não veio na primeira
  // é achado pela busca do servidor, e continua marcado depois dela.
  it('acha o cargo pela busca no servidor e o grava com os outros', async () => {
    const user = userEvent.setup();
    vi.mocked(setUserRoles).mockResolvedValue({
      message: 'Cargos do usuário atualizados.',
      user: { ...CAMILA, roles: [FINANCEIRO, SUPORTE] },
    });
    renderDetail('?tab=roles');

    await user.click(await screen.findByLabelText('Cargos do usuário'));
    expect(
      await screen.findByRole('checkbox', { name: 'Auditoria' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('checkbox', { name: 'Financeiro' })
    ).not.toBeInTheDocument();

    await user.type(screen.getByRole('textbox', { name: 'Buscar...' }), 'fin');
    await user.click(
      await screen.findByRole('checkbox', { name: 'Financeiro' })
    );
    // Uma busca pelo termo inteiro, não uma por tecla.
    expect(searchRoleOptions).toHaveBeenCalledWith('fin');
    expect(searchRoleOptions).not.toHaveBeenCalledWith('f');
    await user.keyboard('{Escape}');

    expect(screen.getByLabelText('Cargos do usuário')).toHaveTextContent(
      /Suporte.*Financeiro|Financeiro.*Suporte/
    );
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));
    await waitFor(() =>
      expect(setUserRoles).toHaveBeenCalledWith('u-camila', [
        'role-suporte',
        'role-financeiro',
      ])
    );
  });

  // Outro administrador trocou os cargos enquanto a pessoa editava só o
  // cadastro: a resposta traz os cargos novos, que não viram troca pendente
  // (o próximo "Salvar" não desfaz a mudança dele).
  it('os cargos que a pessoa não mexeu seguem os do servidor depois de salvar', async () => {
    const user = userEvent.setup();
    const saved = { ...CAMILA, name: 'Camila Souza', roles: [AUDITORIA] };
    vi.mocked(updateUser)
      .mockResolvedValueOnce({ message: 'Usuário atualizado.', user: saved })
      .mockResolvedValue({
        message: 'Usuário atualizado.',
        user: { ...saved, phone: '(48) 99999-9999' },
      });
    renderDetail();

    const name = await screen.findByLabelText('Nome');
    await user.clear(name);
    await user.type(name, 'Camila Souza');
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    expect(
      await screen.findByRole('button', { name: 'Excluir usuário' })
    ).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Cargos' }));
    const roles = await screen.findByLabelText('Cargos do usuário');
    expect(roles).toHaveTextContent('Auditoria');
    expect(roles).not.toHaveTextContent('Suporte');

    await user.click(screen.getByRole('tab', { name: 'Visão geral' }));
    await user.type(
      await screen.findByLabelText('Telefone'),
      '(48) 99999-9999'
    );
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));
    await waitFor(() => expect(updateUser).toHaveBeenCalledTimes(2));
    expect(updateUser).toHaveBeenLastCalledWith('u-camila', {
      phone: '(48) 99999-9999',
    });
    expect(setUserRoles).not.toHaveBeenCalled();
  });

  // Anti-escalonamento: quem decide é o servidor. O cadastro já gravou; a
  // troca de cargos recusada continua pendente, com o toast do servidor (do
  // interceptor, não da tela).
  it('na recusa dos cargos, grava o cadastro e deixa a troca pendente', async () => {
    const user = userEvent.setup();
    vi.mocked(updateUser).mockResolvedValue({
      message: 'Usuário atualizado.',
      user: { ...CAMILA, name: 'Camila Souza' },
    });
    vi.mocked(setUserRoles).mockRejectedValue(
      axiosFailure(403, {
        message: 'Você não pode conceder permissões que não possui.',
      })
    );
    renderDetail();

    const name = await screen.findByLabelText('Nome');
    await user.clear(name);
    await user.type(name, 'Camila Souza');
    await user.click(screen.getByRole('tab', { name: 'Cargos' }));
    await user.click(await screen.findByLabelText('Cargos do usuário'));
    await user.click(
      await screen.findByRole('checkbox', { name: 'Auditoria' })
    );
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    await waitFor(() =>
      expect(setUserRoles).toHaveBeenCalledWith('u-camila', [
        'role-suporte',
        'role-auditoria',
      ])
    );
    expect(updateUser).toHaveBeenCalledWith('u-camila', {
      name: 'Camila Souza',
    });
    expect(vi.mocked(updateUser).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(setUserRoles).mock.invocationCallOrder[0] ?? 0
    );
    expect(
      screen.getByRole('button', { name: 'Salvar alterações' })
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Cargos do usuário')).toHaveTextContent(
      'Auditoria'
    );
    expect(toast.error).not.toHaveBeenCalled();

    // "Descartar" desfaz só a troca de cargos: o nome já é o gravado.
    await user.click(screen.getByRole('button', { name: 'Descartar' }));
    expect(screen.getByLabelText('Cargos do usuário')).not.toHaveTextContent(
      'Auditoria'
    );
    await user.click(screen.getByRole('tab', { name: 'Visão geral' }));
    expect(await screen.findByLabelText('Nome')).toHaveValue('Camila Souza');
  });
});

describe('UserDetailsPage — aba "Sessões"', () => {
  // O servidor não registra sessões: a aba é exemplo de tela, rotulada, e
  // "Encerrar" diz que nada mudou em vez de simular a confirmação.
  it('mostra o aviso de demonstração e não simula o encerramento', async () => {
    const user = userEvent.setup();
    renderDetail('?tab=sessions');

    expect(
      await screen.findByRole('note', { name: 'Dados de demonstração' })
    ).toBeVisible();
    const [endSession] = screen
      .getAllByRole('button', { name: 'Encerrar' })
      .filter((button) => !button.hasAttribute('disabled'));
    if (!endSession) throw new Error('Nenhuma sessão para encerrar.');
    await user.click(endSession);

    expect(toast).toHaveBeenCalledWith(
      'Dados de demonstração: nada foi alterado.',
      { id: 'demoActionToastId' }
    );
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('UserDetailsPage — permissões', () => {
  it('sem editar: campos em leitura, cargos travados e sem bloquear', async () => {
    signIn(['backoffice.users.read', 'backoffice.roles.read']);
    renderDetail();

    expect(await screen.findByLabelText('Nome')).toHaveAttribute('readonly');
    expect(screen.getByLabelText('Telefone')).toHaveAttribute('readonly');
    expect(
      screen.queryByRole('button', { name: 'Bloquear' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Excluir usuário' })
    ).not.toBeInTheDocument();
    // Sem a trilha, sem a aba "Atividade".
    expect(
      screen.queryByRole('tab', { name: 'Atividade' })
    ).not.toBeInTheDocument();
  });

  it('sem editar, o campo de cargos fica desabilitado', async () => {
    signIn(['backoffice.users.read', 'backoffice.roles.read']);
    renderDetail('?tab=roles');

    expect(await screen.findByLabelText('Cargos do usuário')).toBeDisabled();
  });

  it('sem ler cargos: só os nomes, sem opções nem permissões', async () => {
    signIn(['backoffice.users.read', 'backoffice.users.update']);
    renderDetail('?tab=roles');

    expect(await screen.findByText('Suporte')).toBeInTheDocument();
    expect(
      screen.queryByLabelText('Cargos do usuário')
    ).not.toBeInTheDocument();
    expect(searchRoleOptions).not.toHaveBeenCalled();
    expect(fetchPermissionCatalog).not.toHaveBeenCalled();
  });
});

describe('UserDetailsPage — ações', () => {
  it('exclui depois de confirmar e volta para a lista', async () => {
    const user = userEvent.setup();
    vi.mocked(deleteUser).mockResolvedValue(undefined);
    const { router } = renderDetail();

    await user.click(
      await screen.findByRole('button', { name: 'Excluir usuário' })
    );
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Excluir' }));

    await waitFor(() => expect(deleteUser).toHaveBeenCalledWith('u-camila'));
    expect(await screen.findByText('Lista de usuários')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/users');
  });

  // Quem é excluído sai dos cargos: os usuários de cada um e as contagens.
  it('excluir relê o cache dos cargos', async () => {
    const user = userEvent.setup();
    vi.mocked(deleteUser).mockResolvedValue(undefined);
    seedRolesScreenCache();
    renderDetail();

    await user.click(
      await screen.findByRole('button', { name: 'Excluir usuário' })
    );
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Excluir' }));

    await waitFor(() => expect(isInvalidated(CACHED_MEMBERS)).toBe(true));
    expect(isInvalidated(CACHED_ROLE_LIST)).toBe(true);
  });

  it('bloqueia pelo card "Situação" e mostra o status novo', async () => {
    const user = userEvent.setup();
    vi.mocked(setUserActive).mockResolvedValue({
      message: 'Usuário atualizado.',
      user: { ...CAMILA, isActive: false },
    });
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Bloquear' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Bloquear' }));

    await waitFor(() =>
      expect(setUserActive).toHaveBeenCalledWith('u-camila', false)
    );
    expect(await screen.findByText('Bloqueado')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Desbloquear' })
    ).toBeInTheDocument();
  });

  // A confirmação é irmã das abas: trocar de aba com ela aberta não a perde.
  it('a confirmação de bloquear sobrevive à troca de aba', async () => {
    const user = userEvent.setup();
    const { router } = renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Bloquear' }));
    await screen.findByRole('alertdialog');

    // Com o diálogo aberto o ponteiro não alcança as abas; o que muda a aba é
    // a navegação do roteador para `?tab=` (link, voltar do navegador).
    await act(async () => {
      await router.navigate({ to: '.', search: { tab: 'roles' } });
    });

    await waitFor(() =>
      expect(
        screen.getByRole('tab', { name: 'Cargos', hidden: true })
      ).toHaveAttribute('data-state', 'active')
    );
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(setUserActive).not.toHaveBeenCalled();
  });

  it.each([
    [
      'Cancelar',
      (user: UserEvent) =>
        user.click(screen.getByRole('button', { name: 'Cancelar' })),
    ],
    ['Esc', (user: UserEvent) => user.keyboard('{Escape}')],
  ])(
    '%s devolve o foco ao botão que abriu a confirmação',
    async (_name, close) => {
      const user = userEvent.setup();
      renderDetail();

      const trigger = await screen.findByRole('button', { name: 'Bloquear' });
      await user.click(trigger);
      await screen.findByRole('alertdialog');
      await close(user);

      await waitFor(() =>
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      );
      await waitFor(() => expect(trigger).toHaveFocus());
    }
  );

  it('com a aba trocada e o botão desmontado, o foco vai ao painel da aba', async () => {
    const user = userEvent.setup();
    const { router } = renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Bloquear' }));
    await screen.findByRole('alertdialog');
    await act(async () => {
      await router.navigate({ to: '.', search: { tab: 'roles' } });
    });
    await waitFor(() =>
      expect(
        screen.getByRole('tab', { name: 'Cargos', hidden: true })
      ).toHaveAttribute('data-state', 'active')
    );
    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    );
    await waitFor(() => expect(screen.getByRole('tabpanel')).toHaveFocus());
  });

  // O status aparece na aba "Usuários" de cada cargo da pessoa.
  it.each([
    ['Bloquear', true],
    ['Desbloquear', false],
  ])(
    '"%s" relê os usuários dos cargos, não as contagens',
    async (action, isActive) => {
      const user = userEvent.setup();
      vi.mocked(fetchUser).mockResolvedValue({
        user: { ...CAMILA, isActive },
      });
      vi.mocked(setUserActive).mockResolvedValue({
        message: 'Usuário atualizado.',
        user: { ...CAMILA, isActive: !isActive },
      });
      seedRolesScreenCache();
      renderDetail();

      await user.click(await screen.findByRole('button', { name: action }));
      const dialog = await screen.findByRole('alertdialog');
      await user.click(within(dialog).getByRole('button', { name: action }));

      await waitFor(() =>
        expect(setUserActive).toHaveBeenCalledWith('u-camila', !isActive)
      );
      await waitFor(() => expect(isInvalidated(CACHED_MEMBERS)).toBe(true));
      expect(isInvalidated(CACHED_ROLE_LIST)).toBe(false);
    }
  );
});

// O formulário fica acima das abas: trocar de aba não perde nem pergunta;
// sair da tela com a edição não salva pergunta, pelo guard global.
describe('UserDetailsPage — edição não salva', () => {
  async function editName(user: ReturnType<typeof userEvent.setup>) {
    const name = await screen.findByLabelText('Nome');
    await user.clear(name);
    await user.type(name, 'Outro Nome');
  }

  it('com alteração, trocar de aba não pergunta e mantém a edição', async () => {
    const user = userEvent.setup();
    const { router } = renderDetail();

    await editName(user);
    await user.click(screen.getByRole('tab', { name: 'Cargos' }));

    await waitFor(() =>
      expect(router.state.location.search).toEqual({ tab: 'roles' })
    );
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Visão geral' }));
    expect(await screen.findByLabelText('Nome')).toHaveValue('Outro Nome');
  });

  it('com alteração, sair da tela pergunta; "Continuar editando" fica', async () => {
    const user = userEvent.setup();
    const { router } = renderDetail();

    await editName(user);
    await act(async () => {
      void router.navigate({ to: '/users' });
    });
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Descartar as alterações?',
    });
    await user.click(
      within(dialog).getByRole('button', { name: 'Continuar editando' })
    );

    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    );
    expect(router.state.location.pathname).toBe('/users/u-camila');
    expect(screen.getByLabelText('Nome')).toHaveValue('Outro Nome');
  });

  it('depois de salvar, sai sem perguntar', async () => {
    const user = userEvent.setup();
    vi.mocked(updateUser).mockResolvedValue({
      message: 'Usuário atualizado.',
      user: { ...CAMILA, name: 'Outro Nome' },
    });
    const { router } = renderDetail();

    await editName(user);
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));
    expect(
      await screen.findByRole('button', { name: 'Excluir usuário' })
    ).toBeInTheDocument();
    await act(async () => {
      void router.navigate({ to: '/users' });
    });

    expect(await screen.findByText('Lista de usuários')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});
