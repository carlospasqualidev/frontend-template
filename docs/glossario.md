# Glossário

Um nome por conceito, e um texto por ação. Toda tela, toast, Ajuda e mensagem do servidor usa o termo desta lista. Termo novo de domínio entra aqui **antes** de ir para a tela, no mesmo PR; renomear um termo é mudar esta linha e varrer as telas no mesmo PR.

Por que existe: num projeto derivado deste template, duas pessoas chamaram a mesma coisa de "título" e "dívida", e a empresa ora de "credor", ora de "credora", às vezes na mesma aba. Ninguém errou sozinho; faltava a lista.

## Conceitos

| Termo   | O que é                                       | Não use               |
| ------- | --------------------------------------------- | --------------------- |
| Usuário | Pessoa com login numa empresa                 | conta, membro         |
| Cargo   | Conjunto de permissões atribuído a usuários   | perfil, papel, função |
| Empresa | O cliente do sistema, dono dos dados (tenant) | organização, conta    |

Ao derivar um projeto, troque os exemplos acima pelos conceitos do domínio dele, com gênero e plural quando não forem óbvios (ex.: "a credora", "os títulos").

## Ações

| Ação                                    | Texto                                             | Não use                    |
| --------------------------------------- | ------------------------------------------------- | -------------------------- |
| Apagar um registro                      | Excluir                                           | Apagar, Remover, Deletar   |
| Tirar um item de uma lista sem apagá-lo | Remover                                           | Excluir                    |
| Repetir o que falhou                    | Tentar novamente                                  | Tentar de novo, Recarregar |
| Gravar alterações de um registro        | Salvar alterações (tela) · Salvar (modal, cartão) | Gravar, Confirmar          |
| Desfazer a edição não salva             | Descartar                                         | Cancelar, Limpar           |
