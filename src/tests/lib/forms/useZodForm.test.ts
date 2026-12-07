import { createElement, type FormHTMLAttributes } from 'react';
import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { useZodForm } from '@/lib/forms/useZodForm';

const schema = z.object({ name: z.string().min(1) });

const REQUIRED_MESSAGE = 'Informe o nome.';
const requiredSchema = z.object({
  name: z.string().min(1, REQUIRED_MESSAGE),
});

function NameField() {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useZodForm({ schema: requiredSchema, defaultValues: { name: '' } });

  return createElement<FormHTMLAttributes<HTMLFormElement>>(
    'form',
    { noValidate: true, onSubmit: handleSubmit(() => undefined) },
    createElement('input', { 'aria-label': 'Nome', ...register('name') }),
    createElement('button', { type: 'button' }, 'Fora'),
    createElement('button', { type: 'submit' }, 'Enviar'),
    errors.name ? createElement('p', null, errors.name.message) : null
  );
}

function renderForm(name: string) {
  return renderHook(() => useZodForm({ schema, defaultValues: { name } }));
}

// A trava solta numa tarefa seguinte, depois de a tela renderizar o `loading`.
const nextTask = (): Promise<void> =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

describe('useZodForm, trava do envio duplo', () => {
  it('dois envios seguidos chamam o callback uma vez', async () => {
    const onValid = vi.fn();
    const { result } = renderForm('Maria');

    await act(async () => {
      const submit = result.current.handleSubmit(onValid);
      await Promise.all([submit(), submit()]);
    });

    expect(onValid).toHaveBeenCalledTimes(1);
  });

  it('o envio ignorado cancela o submit nativo do formulário', async () => {
    const { result } = renderForm('Maria');
    const preventDefault = vi.fn();
    const event = { preventDefault, persist: vi.fn() };

    await act(async () => {
      const submit = result.current.handleSubmit(vi.fn());
      await Promise.all([submit(), submit(event as never)]);
    });

    expect(preventDefault).toHaveBeenCalled();
  });

  it('depois de terminar, um novo envio funciona', async () => {
    const onValid = vi.fn();
    const { result } = renderForm('Maria');

    await act(() => result.current.handleSubmit(onValid)());
    await nextTask();
    await act(() => result.current.handleSubmit(onValid)());

    expect(onValid).toHaveBeenCalledTimes(2);
  });

  it('validação reprovada solta a trava', async () => {
    const onValid = vi.fn();
    const onInvalid = vi.fn();
    const { result } = renderForm('');

    await act(() => result.current.handleSubmit(onValid, onInvalid)());
    expect(onInvalid).toHaveBeenCalledTimes(1);

    act(() => result.current.setValue('name', 'Maria'));
    await nextTask();
    await act(() => result.current.handleSubmit(onValid, onInvalid)());

    expect(onValid).toHaveBeenCalledTimes(1);
  });

  it('callback que lança solta a trava', async () => {
    const onValid = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('falhou');
      })
      .mockImplementation(() => undefined);
    const { result } = renderForm('Maria');

    await act(async () => {
      await expect(result.current.handleSubmit(onValid)()).rejects.toThrow(
        'falhou'
      );
    });
    await nextTask();
    await act(() => result.current.handleSubmit(onValid)());

    expect(onValid).toHaveBeenCalledTimes(2);
  });
});

describe('useZodForm, momento da validação', () => {
  it('campo obrigatório vazio mostra a mensagem só ao sair do campo', async () => {
    const user = userEvent.setup();
    render(createElement(NameField));

    const field = screen.getByLabelText('Nome');

    await user.type(field, 'M');
    await user.clear(field);
    await nextTask();
    expect(screen.queryByText(REQUIRED_MESSAGE)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Fora' }));
    expect(await screen.findByText(REQUIRED_MESSAGE)).toBeInTheDocument();

    // Antes do primeiro envio o erro só muda no blur: digitar não revalida.
    await user.type(field, 'M');
    await nextTask();
    expect(screen.getByText(REQUIRED_MESSAGE)).toBeInTheDocument();
  });

  it('depois do envio, digitar um valor válido limpa o erro sem sair do campo', async () => {
    const user = userEvent.setup();
    render(createElement(NameField));

    await user.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByText(REQUIRED_MESSAGE)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Nome'), 'M');

    await waitFor(() =>
      expect(screen.queryByText(REQUIRED_MESSAGE)).not.toBeInTheDocument()
    );
  });
});
