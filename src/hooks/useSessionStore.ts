import { isAxiosError } from 'axios';
import { create } from 'zustand';

import { ANALYTICS_EVENTS } from '@/lib/analytics';
import {
  captureUserEvent,
  identifyAnalyticsUser,
  resetAnalyticsUser,
} from '@/lib/analyticsUser';
import { sendErrorMessage } from '@/services/api/errorHandlers';
import { sessionUserRef } from '@/services/api/sessionUserRef';
import { sessionService } from '@/services/session/sessionService';
import type { IUser } from '@/types/user/types';

export interface ISessionStore {
  user: IUser | null;
  setUser: (user: IUser | null) => void;
  /**
   * Encerra a sessão. `track: false` só no logout recebido de outra aba: o
   * `user_signed_out` sai uma vez, na aba que originou a saída; o reset do
   * analytics acontece igual.
   */
  signOut: (options?: { track?: boolean }) => Promise<void>;
  /**
   * Relê a pessoa da sessão (`GET /client/users/me`) quando as permissões
   * dela podem ter mudado com a sessão aberta (editar um cargo que ela tem):
   * menu e botões passam a seguir as novas sem recarregar. Nunca rejeita: na
   * falha, a sessão continua como está, sem toast e sem ir ao login.
   */
  refreshUser: () => Promise<void>;
}

export const useSessionStore = create<ISessionStore>((set, get) => ({
  user: null,
  // Ponto único que liga a sessão ao analytics: com usuário identifica, sem
  // usuário libera a identidade (o próximo usuário do navegador não a herda).
  setUser: (user) => {
    sessionUserRef.set(user);
    set({ user });
    if (user) {
      identifyAnalyticsUser(user);
    } else {
      resetAnalyticsUser();
    }
  },
  signOut: async (options) => {
    try {
      await sessionService.signOut();
    } finally {
      // Mesmo com o servidor falhando a sessão local acaba: o evento sai ainda
      // com a identidade de quem saiu, antes do reset do `setUser(null)`.
      const signedOutUser = get().user;
      if (signedOutUser && options?.track !== false) {
        captureUserEvent(ANALYTICS_EVENTS.USER_SIGNED_OUT, signedOutUser);
      }
      get().setUser(null);
    }
  },
  refreshUser: async () => {
    try {
      const { user } = await sessionService.refresh();
      // A sessão saiu (ou virou outra) enquanto a leitura corria: não volta.
      if (get().user?.id !== user.id) return;
      get().setUser(user);
    } catch (error) {
      // A gravação que pediu a releitura já deu certo, com o toast dela. Menu
      // e botões seguem as permissões anteriores até a próxima leitura. A
      // resposta fora do contrato é inesperada: vai ao reporte, sem toast.
      if (isAxiosError(error)) {
        console.info('Não foi possível reler as permissões da sessão.', {
          status: error.response?.status,
        });
        return;
      }
      console.error('Resposta inesperada ao reler a sessão.', error);
      void sendErrorMessage({ error });
    }
  },
}));
