import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  DefinitionItem,
  DefinitionList,
} from '@/components/global/definitionList/definitionList';

describe('DefinitionList (global)', () => {
  it('liga cada rótulo ao seu valor com dt e dd dentro de um dl', () => {
    const { container } = render(
      <DefinitionList>
        <DefinitionItem label="Desde">11/12/2026</DefinitionItem>
        <DefinitionItem label="Até">10/01/2027</DefinitionItem>
      </DefinitionList>
    );

    const list = container.querySelector('dl');
    expect(list).toBeInTheDocument();
    const terms = [...container.querySelectorAll('dt')].map(
      (term) => term.textContent
    );
    const values = [...container.querySelectorAll('dd')].map(
      (value) => value.textContent
    );
    expect(terms).toEqual(['Desde', 'Até']);
    expect(values).toEqual(['11/12/2026', '10/01/2027']);
    expect(screen.getByText('Desde').closest('div')).toContainElement(
      screen.getByText('11/12/2026')
    );
  });

  it('divide em duas colunas por padrão e empilha com columns={1}', () => {
    const { container, rerender } = render(
      <DefinitionList>
        <DefinitionItem label="Desde">11/12/2026</DefinitionItem>
      </DefinitionList>
    );
    expect(container.querySelector('dl')).toHaveClass('sm:grid-cols-2');

    rerender(
      <DefinitionList columns={1}>
        <DefinitionItem label="Desde">11/12/2026</DefinitionItem>
      </DefinitionList>
    );
    expect(container.querySelector('dl')).not.toHaveClass('sm:grid-cols-2');
  });
});
