import type { Meta, StoryObj } from '@storybook/tanstack-react';

import { Card } from '@/components/global/card/card';
import {
  DefinitionItem,
  DefinitionList,
} from '@/components/global/definitionList/definitionList';

const meta = {
  title: 'Globais/DefinitionList',
  component: DefinitionList,
  parameters: {
    layout: 'padded',
    docs: {
      description: {
        component:
          'Lista de propriedade → valor (`<dl>`). O fato principal de um card (situação, quem, desde quando, até quando) e os limites de que a decisão depende entram aqui, com rótulo, e não em frase solta nem em rodapé `muted`. `columns={1}` empilha sempre. Ver "Hierarquia de informação" em `docs/claude/ui.md`.',
      },
    },
  },
  args: { children: null },
} satisfies Meta<typeof DefinitionList>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Vitrine: Story = {
  render: () => (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Duas colunas (padrão)">
        <DefinitionList>
          <DefinitionItem label="Responsável">Ana Silva</DefinitionItem>
          <DefinitionItem label="Desde">11/12/2026</DefinitionItem>
          <DefinitionItem label="Até">10/01/2027</DefinitionItem>
          <DefinitionItem label="Limite de desconto">
            10% do saldo
          </DefinitionItem>
        </DefinitionList>
      </Card>
      <Card title="Uma coluna, com valor ausente">
        <DefinitionList columns={1}>
          <DefinitionItem label="Cadastrado em">02/03/2026</DefinitionItem>
          <DefinitionItem label="Último acesso">—</DefinitionItem>
        </DefinitionList>
      </Card>
    </div>
  ),
};
