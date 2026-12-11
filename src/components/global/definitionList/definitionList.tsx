import { type ReactNode } from 'react';

import { Typography } from '@/components/ui/typography';
import { cn } from '@/lib/utils';

interface IDefinitionListProps {
  children: ReactNode;
  /** `2` (padrão) divide em duas colunas a partir de `sm`; `1` empilha sempre. */
  columns?: 1 | 2;
  className?: string;
}

/**
 * Lista de propriedade → valor (`<dl>` semântico): o fato de um registro com o
 * rótulo dele, em vez de uma frase solta que esconde o dado no meio do texto.
 * Use para situação, prazos, limites, datas e responsáveis num `Card`. Prazo,
 * limite e valor de que a decisão depende entram aqui, nunca num rodapé `muted`
 * (ver "Hierarquia de informação" em `docs/claude/ui.md`).
 */
export function DefinitionList({
  children,
  columns = 2,
  className,
}: IDefinitionListProps) {
  return (
    <dl
      className={cn('grid gap-4', columns === 2 && 'sm:grid-cols-2', className)}
    >
      {children}
    </dl>
  );
}

interface IDefinitionItemProps {
  label: string;
  children: ReactNode;
  className?: string;
}

/** Um par rótulo → valor da `DefinitionList`. Valor ausente: passe "—". */
export function DefinitionItem({
  label,
  children,
  className,
}: IDefinitionItemProps) {
  return (
    <div className={cn('space-y-1', className)}>
      <dt>
        <Typography as="span" variant="small" className="text-muted-foreground">
          {label}
        </Typography>
      </dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}
