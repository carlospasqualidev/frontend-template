import { toast } from 'sonner';

import {
  extractResponseMessage,
  hasResponseMessage,
  type ICatchHandler,
  type IThenHandler,
} from '@/services/api/types';

function isSilentError(err: ICatchHandler): boolean {
  const silentError = err.config?.silentError;

  if (silentError === undefined || typeof silentError === 'boolean') {
    return silentError === true;
  }

  const status = err.response?.status;
  return status !== undefined && silentError.includes(status);
}

/**
 * Interceptor de erro: exibe a mensagem do servidor (ou uma genérica) num
 * toast. A chamada feita com `silentError: true` no config não exibe nada; com
 * uma lista de status (`silentError: [401]`), só essas respostas ficam sem
 * toast.
 */
export const catchHandler = (err: ICatchHandler) => {
  if (isSilentError(err)) {
    return;
  }

  const message = extractResponseMessage(err.response?.data);

  if (message) {
    toast.error(message, { id: 'errorToastId' });
    return;
  }

  if (err.response?.status) {
    toast.error(`Erro ${err.response.status}`, { id: 'errorToastId' });
    return;
  }

  toast.error('Erro de comunicação', { id: 'errorToastId' });
};

/**
 * Interceptor de sucesso. Se a resposta carrega `data.message`, exibe um
 * toast de sucesso automaticamente — pensado para confirmações de
 * mutations (criar/atualizar/excluir). Se a sua API anexa `message` em
 * respostas de listagem, ajuste o backend ou troque este interceptor por
 * um opt-in explícito por chamada.
 */
export const thenHandler = (res: IThenHandler) => {
  if (hasResponseMessage(res?.data)) {
    toast.success(res.data.message);
  }
};
