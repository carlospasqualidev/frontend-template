# Frontend Template

Template base para iniciar novos projetos de frontend, com uma stack moderna já
configurada (roteamento type-safe, UI, formulários validados, estado, data
fetching, testes, lint e hooks de commit).

## Stack

| Área          | Ferramenta                                                   |
| ------------- | ------------------------------------------------------------ |
| Build / Dev   | [Vite](https://vite.dev) 8                                   |
| UI            | React 19 + TypeScript                                        |
| Estilo        | Tailwind CSS v4 + [shadcn/ui](https://ui.shadcn.com) (Radix) |
| Roteamento    | [TanStack Router](https://tanstack.com/router) (code-based)  |
| Data fetching | [TanStack Query](https://tanstack.com/query)                 |
| Estado global | [Zustand](https://zustand-demo.pmnd.rs)                      |
| Formulários   | React Hook Form + [Zod](https://zod.dev)                     |
| HTTP          | Axios (instância em `services/api`)                          |
| Notificações  | [Sonner](https://sonner.emilkowal.ski)                       |
| Testes        | Vitest + Testing Library; Playwright (E2E)                   |
| Qualidade     | ESLint + Prettier + Husky + lint-staged                      |

## Requisitos

- Node.js 26 LTS (>= 26.13)
- pnpm (versão fixada em `packageManager`; o Node 26 não traz o corepack: se o comando `pnpm` não existir, rode `npm i -g corepack` e depois `corepack enable`)

## Começando

```bash
pnpm install
cp .env.example .env   # ajuste as variáveis
pnpm run dev
```

O app fala com o backend `../server-template` (suba-o com
`pnpm run db:up && pnpm run dev` lá dentro; na primeira vez, siga antes o
**Começando** do README dele: install, `.env`, migrations e seed; `VITE_API_URL`
aponta para ele): sem ele no ar, o login não entra. Ver [Modo híbrido](#modo-híbrido).

## Scripts

| Script                      | Descrição                                                                              |
| --------------------------- | -------------------------------------------------------------------------------------- |
| `pnpm run dev`              | Servidor de desenvolvimento                                                            |
| `pnpm run build`            | Typecheck + build de produção                                                          |
| `pnpm run preview`          | Pré-visualiza o build                                                                  |
| `pnpm run lint`             | ESLint                                                                                 |
| `pnpm run format`           | Prettier (escrita)                                                                     |
| `pnpm run format:check`     | Prettier (só confere; entra no `check`)                                                |
| `pnpm run typecheck`        | Checagem de tipos (`tsc -b`)                                                           |
| `pnpm test`                 | Executa a suíte de testes uma vez                                                      |
| `pnpm run test:related`     | Só os testes afetados pelas mudanças não commitadas                                    |
| `pnpm run test:watch`       | Testes em modo watch                                                                   |
| `pnpm run check`            | Roda `lint + format:check + typecheck + test` em sequência                             |
| `pnpm run test:e2e`         | E2E contra o `../server-template` no ar (ver [E2E](#e2e))                              |
| `pnpm run test:e2e:posthog` | E2E do analytics contra o build de produção, sem backend (ver [Analytics](#analytics)) |
| `pnpm run test:layers`      | Empilhamento (z-index) contra o Storybook, sem backend                                 |
| `pnpm run storybook`        | Storybook em modo dev (porta 6006)                                                     |
| `pnpm run build-storybook`  | Build estático do Storybook em `storybook-static/`                                     |
| `pnpm run clean`            | Limpa `dist/` e caches (`node_modules/.tmp`, `.vite`, `.cache`)                        |

## Convenções de repositório

- [`.editorconfig`](.editorconfig) padroniza encoding/EOL/indent entre editores.
- [`.gitattributes`](.gitattributes) força `eol=lf` em arquivos de texto — sem isso, clonar no Windows gera diffs de CRLF↔LF a cada PR.
- Husky tem dois hooks:
  - `pre-commit` (existente): roda `lint-staged` (ESLint + Prettier no que foi staged).
  - `pre-push` (novo): roda `pnpm run typecheck && pnpm test`. Erro de tipo ou teste quebrado para o push antes do servidor.
- Antes de pushar manualmente: `pnpm run check` (lint + format:check + typecheck + test).
- CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) roda em **Node 26** (lê o `.nvmrc`).

## Atualizar dependências

Versões com menos de 7 dias são bloqueadas (`minimumReleaseAge`). Para um patch de segurança urgente, libere só a versão exata em `minimumReleaseAgeExclude` no `pnpm-workspace.yaml` e remova a linha depois de 7 dias. Fonte: https://pnpm.io/settings/dependency-resolution#minimumreleaseageexclude (aceita `pacote@versão`).

## Variáveis de ambiente

As variáveis são validadas na inicialização em [`src/lib/env.ts`](src/lib/env.ts).
Se algo estiver ausente ou malformado, o app falha rápido com mensagem clara.
Ao adicionar uma env, declare-a no schema **e** em [`.env.example`](.env.example).

| Variável                   | Obrigatória | Descrição                                                                                                                      |
| -------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `VITE_API_URL`             | sim         | URL base da API                                                                                                                |
| `VITE_PROJECT_NAME`        | não         | Nome do projeto (`app_name` no analytics)                                                                                      |
| `VITE_PROJECT_ENVIRONMENT` | não         | Ambiente lógico (ex.: Sandbox/Production)                                                                                      |
| `VITE_PROJECT_SIDE`        | não         | Lado da app (ex.: Client/Backoffice)                                                                                           |
| `VITE_BUSINESS_TIME_ZONE`  | não         | Fuso IANA do dia do negócio (padrão `America/Sao_Paulo`)                                                                       |
| `VITE_POSTHOG_API_KEY`     | não         | Chave pública do projeto PostHog; vazia, o analytics fica desligado (ver [Analytics](#analytics))                              |
| `VITE_POSTHOG_HOST`        | não         | URL da API do PostHog (ex.: `https://eu.i.posthog.com`); vazia, o analytics fica desligado; valor que não é URL derruba o boot |

## Analytics

O template envia eventos de produto, navegação e erros ao [PostHog](https://posthog.com).
Tudo vive em [`src/lib/`](src/lib): `posthog.ts` (SDK e guardas), `analytics.ts`
(vocabulário de eventos), `analyticsUser.ts` (identidade e eventos de usuário) e
`errorReporting.ts` (erros).

### Ligar

Preencha `VITE_POSTHOG_API_KEY` (a chave pública do projeto) e `VITE_POSTHOG_HOST`
no `.env`. Sem a chave, com a chave e sem o host, ou fora do build de produção, o
SDK não inicia, nenhuma requisição sai e o app sobe normal: é o esperado, não um
defeito.

Para ver o primeiro evento, com as duas variáveis preenchidas, rode
`pnpm run build` e `pnpm run preview`. O `pnpm run dev` nunca captura, e as
variáveis `VITE_*` entram no build, então mudou o valor, gere o build de novo.

### O que já vem pronto

Propriedades presentes nos eventos, e quem preenche cada uma:

| Propriedade       | Quem preenche                                                          |
| ----------------- | ---------------------------------------------------------------------- |
| `app_environment` | `initAnalytics`, de `VITE_PROJECT_ENVIRONMENT` (omitida se vazia)      |
| `app_platform`    | `initAnalytics`, sempre `web`                                          |
| `app_name`        | `initAnalytics`, de `VITE_PROJECT_NAME` (padrão `Frontend`)            |
| `app_version`     | `initAnalytics`, do `version` do `package.json`                        |
| `is_internal`     | `identifyAnalyticsUser`, ao entrar a sessão                            |
| `company_id`      | `identifyAnalyticsUser`, só quando o usuário tem `companyId` não vazio |

O `resetAnalyticsUser` roda no logout (`setUser(null)`) e só reseta quando o SDK
guarda uma pessoa identificada, inclusive a de uma sessão que expirou com o app
fechado: apaga `is_internal` e `company_id` e registra de novo só as quatro do
`initAnalytics`. Com o SDK já anônimo, não reseta, para preservar o id anônimo
até o `identify`.

O `identifyAnalyticsUser` também troca a pessoa: se o SDK ainda guarda outra
pessoa identificada (`distinct_id` diferente do `user.id`), reseta antes do
`identify`, que então sai como `$identify` com o `$anon_distinct_id` novo. Com o
mesmo id não reseta; anônimo, só identifica. Limite conhecido: antes do login, o
`$pageview` e o autocapture das telas `/login` e `/signup` continuam na pessoa
anterior, porque abrir a tela não reseta (resetar ali apagaria a identidade de
outra aba logada, que compartilha o armazenamento do SDK).

O `captureAnalyticsEvent` não preenche nada: quem chama passa todas as
propriedades. O `captureUserEvent(event, user)` monta as seis a partir do usuário.

**Identificação.** O `distinct_id` é o `user.id`, sem nome nem e-mail, e só quem se
identificou ganha perfil. Eventos que o front emite:

- `user_signed_in`: no login.
- `user_registered`: só no cadastro (o cadastro não emite `user_signed_in`).
- `user_signed_out`: só na aba que originou a saída; a outra aba apenas faz o reset.

O vocabulário também tem `job_executed`, mas o front não o emite.

**Navegação.**

- `$pageview` a cada troca de rota, só com origem e caminho: sem query e sem hash,
  inclusive no referrer e na URL de entrada. O que a pessoa digita na busca da URL
  não chega ao PostHog.
- Autocapture ligado, com texto e atributos dos elementos mascarados (sobram a tag
  e a posição).
- Gravação de sessão desligada. Não a ligue sem decidir antes o consentimento.
- `$pageleave` é automático do SDK e não faz parte da lista. A regra "nenhum evento
  fora da lista" vale para nomes sem `$`.

### Adicionar um evento

1. Crie a constante em `ANALYTICS_EVENTS`, em
   [`src/lib/analytics.ts`](src/lib/analytics.ts): nome em `snake_case`, sem `$`. Ela
   entra sozinha no tipo `AnalyticsEventName`.
2. Emita com `captureUserEvent(ANALYTICS_EVENTS.MEU_EVENTO, user)`.

```ts
captureUserEvent(ANALYTICS_EVENTS.USER_SIGNED_IN, user);
```

O `analytics.ts` é copiado literalmente nos três templates (server, web e mobile):
mudar um nome é mudar o contrato dos três.

Hoje o evento não aceita propriedade própria: só as seis globais.

Chamar o SDK direto (`analyticsClient.capture` ou `posthog.capture`) perde a
checagem de tipo do nome e das chaves proibidas e o preenchimento das globais por
evento. Seguem valendo a lista de propriedades bloqueadas do SDK, o filtro de URL
(`before_send`) e as globais já registradas, mas o `analyticsClient` ainda é
inerte e o `posthog` direto não passa pela guarda.

### O que não fazer

Nunca mande `password`, `token`, `authorization`, `cpf`, `cnpj` nem `email` como
propriedade; o tipo recusa as seis. E-mail nunca é identificador.

Uma ressalva sobre `token`: o SDK exclui as outras cinco chaves por uma lista de
bloqueio própria (`property_denylist`), mas deixa `token` de fora, porque nas
propriedades de um evento `token` é a chave pública do projeto, gravada pelo
próprio SDK, e bloqueá-la faz o PostHog recusar tudo (401). Quem impede `token` do
chamador é o tipo.

### Filtro de tráfego interno

`is_internal` é `true` quando o e-mail do usuário termina em
`@adasoftwarehouse.com` (sem diferenciar maiúsculas; `.com.br` dá `false`). Isso só
marca o evento: a segunda camada é configuração no projeto PostHog, não código. Nos
relatórios, exclua os eventos com `is_internal = true` (veja a documentação do
PostHog para o passo a passo da versão que você usa).

### Erros

O reporte de erros passa pelo mesmo SDK, por `reportError`
([`src/lib/errorReporting.ts`](src/lib/errorReporting.ts)), e só depende das duas
variáveis acima. O canal antigo (`VITE_ERROR_LOG_URL` e o `sendErrorMessage`) foi
removido: em projeto antigo, apague `VITE_ERROR_LOG_URL` do `.env`, ela não é mais
lida.

- Sai só `$exception`, com `type`, `mechanism` e os frames da pilha; `value` vai
  sempre vazio e, com sessão, o `distinct_id` é o id do usuário.
- Só entram frames de scripts do app (a origem da página e a do `BASE_URL`). Com os
  assets numa CDN fora do `BASE_URL`, o erro chega sem pilha.
- Erro tratado é reportado uma vez, não duas.

Convenções do front: [`docs/conventions/http-and-state.md`](docs/conventions/http-and-state.md).

### Testes

`pnpm run test:e2e:posthog` roda contra o build de produção, com chave e host
fictícios (`.test`), na porta 4174 (`POSTHOG_E2E_PORT`) e com a API simulada: não
precisa de server nem de projeto PostHog real. É separado do `pnpm run test:e2e`.

### Pontos em aberto

- O fallback de erro diz "nossa equipe foi notificada" mesmo com o SDK inerte.
- `VITE_PROJECT_SIDE` está no schema, mas nenhum código a lê.
- "Tentar novamente", com a tela ainda quebrada, gera 2 erros por clique.

## Modo híbrido

Tela com rota no backend fala só com ele, sem modo fictício: a sessão (login,
cadastro, logout e validação, com as permissões efetivas e o tempo de
inatividade), as configurações do sistema, a trilha de auditoria, o upload e a
gestão de usuários (lista com filtros no servidor, criação, edição, bloqueio,
exclusão e os cargos de cada usuário, no modelo do servidor: vários cargos por
usuário, status ativo ou bloqueado), a gestão de cargos (lista com busca,
criação, edição, cópia e exclusão, as permissões numa árvore de módulos, grupos
e ações do catálogo do servidor, e os usuários de cada cargo; o Administrador só
aparece), Minha conta (o próprio perfil, a foto e a
troca de senha) e a home (total de usuários, novos no mês, atividade recente e
atalhos para as telas). Os E2E dessas telas rodam contra o server real (ver
[E2E](#e2e)). A tela mostra desabilitado o que o servidor recusaria (a
permissão que quem edita não tem), mas quem decide é o servidor: a recusa dele
chega num toast.

O que o backend não atende continua como exemplo de tela, com o aviso
"Dados de demonstração" visível em cada parte: autenticação em 2 fatores,
sessões ativas (da conta e do usuário), preferências de notificação, plano e
cobrança, convites, pendências e as métricas da home sem rota. Os dados dessas
partes ficam em arquivos `*Demo.ts`, e nada nelas é gravado.

A suíte de unidade (`pnpm test`) e o Storybook não precisam do backend.

## Estrutura de pastas

```
src/
├── assets/             # imagens e estáticos importados
├── components/
│   ├── global/         # abstrações da aplicação (card, modal, empty, skeleton, button, confirmDialog, form/, layout/, sidebar/, dataTable/)
│   └── ui/             # primitivos shadcn/ui (gerados via CLI)
├── hooks/              # hooks reutilizáveis (tema, sessão, mobile...)
├── lib/                # utilidades puras (env, datas, forms, queryClient, cn)
├── screens/            # telas, cada uma com seu `routes.ts` co-localizado
├── services/           # camada de acesso a dados (api, session...)
├── types/              # tipos compartilhados de domínio
├── index.css           # tokens de design (cor da marca, dark mode, paleta)
├── routes.tsx          # árvore de rotas raiz
└── main.tsx            # entrypoint (providers globais)
```

### Convenções

- Imports internos usam o alias `@/` (ex.: `@/components/ui/button`).
- Componentes do shadcn em `components/ui` mantêm o padrão `kebab-case`.
- Código próprio usa `camelCase` para arquivos `.ts`/`.tsx`.
- Cada tela em `screens/` expõe suas rotas em um `routes.ts` próprio, montado em
  `src/routes.tsx`.

## Padrões

### Componentes globais (`components/global/`)

Wrappers sobre primitivos do shadcn que padronizam API, defaults visuais (incluindo dark mode) e integração com `react-hook-form`. Prefira estes antes de cair direto no `components/ui/`:

| Abstração          | Caminho                                                                                               | Uso                                                                                                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Card`             | [`global/card/card.tsx`](src/components/global/card/card.tsx)                                         | Container com `title` + `description` + `children`. Dark mode resolvido.                                                                                                |
| `Modal`            | [`global/modal/modal.tsx`](src/components/global/modal/modal.tsx)                                     | Dialog no desktop, drawer no mobile. Controlado por `open`/`setOpen`.                                                                                                   |
| `Empty`            | [`global/empty/empty.tsx`](src/components/global/empty/empty.tsx)                                     | Empty state com ícone opcional e CTA via `children`.                                                                                                                    |
| `Skeleton*`        | [`global/skeleton/skeleton.tsx`](src/components/global/skeleton/skeleton.tsx)                         | `SkeletonText`, `SkeletonValue`, `SkeletonBadge`, `SkeletonAvatar`. Skeleton **só no dado**, não no card inteiro.                                                       |
| `Button`           | [`global/button/button.tsx`](src/components/global/button/button.tsx)                                 | Estende o Button do shadcn com prop `loading` (spinner + disable automático).                                                                                           |
| `ConfirmDialog`    | [`global/confirmDialog/confirmDialog.tsx`](src/components/global/confirmDialog/confirmDialog.tsx)     | Confirmação para ações destrutivas/reversíveis. Uncontrolled (`trigger`) ou controlled (`open`/`setOpen`). Loading interno + auto-close.                                |
| `PageHeader`       | [`global/pageHeader/pageHeader.tsx`](src/components/global/pageHeader/pageHeader.tsx)                 | Cabeçalho padrão de tela: título, descrição e área opcional de ações. Usado em `home/`.                                                                                 |
| `DemoNotice`       | [`global/demoNotice/demoNotice.tsx`](src/components/global/demoNotice/demoNotice.tsx)                 | Aviso "Dados de demonstração" em toda parte que o backend não atende: `badge` no cabeçalho do card, `banner` no topo de uma aba inteira.                                |
| `ErrorFallback`    | [`global/errorFallback/`](src/components/global/errorFallback)                                        | Tela de erro: cheia no app e nas rotas públicas, no lugar do conteúdo (com o menu) nas telas protegidas. `RouteErrorFallback` a liga ao roteador.                       |
| `Layout` + sidebar | [`global/layout/`](src/components/global/layout) + [`global/sidebar/`](src/components/global/sidebar) | Shell autenticado: `SidebarProvider` + `AppSidebar` + header com `SidebarTrigger`, breadcrumb e `Outlet`.                                                               |
| Form fields        | [`global/form/`](src/components/global/form)                                                          | `InputField`, `Select`, `MultiSelect`, `Checkbox`, `Switch`, `TextArea`, `DateField`, `DateTimeField`, `FieldGroup`. Uncontrolled ou controlled via `control` + `name`. |
| `DataTable`        | [`global/dataTable/`](src/components/global/dataTable)                                                | Tabela server-side com filtros declarativos, ordenação, paginação. Estado em memória (`useDataTableQuery`) ou na URL (`useDataTableUrlQuery`).                          |

Veja todas em ação no Storybook (`pnpm run storybook`, porta 6006). Cada componente tem uma vitrine mostrando suas variações.

### Adicionar um componente shadcn/ui

```bash
pnpm exec shadcn@latest add button
```

Customize localmente quando precisar. Se criar um wrapper genérico em `components/global/`, siga o padrão: pasta `global/<nome>/<nome>.tsx`, interface prefixada com `I`, primitivo importado como `XPrimitive`.

### Nova tela + rota

1. Crie `src/screens/minha-tela/index.tsx` exportando o componente.
2. Crie `src/screens/minha-tela/routes.ts` com `createRoute`, usando
   `lazyRouteComponent` para code-splitting:

   ```ts
   import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
   import { protectedLayoutRoute } from '@/routes';

   export const minhaTelaRoute = createRoute({
     getParentRoute: () => protectedLayoutRoute,
     path: '/minha-tela',
     staticData: { breadcrumb: 'Minha tela' },
     component: lazyRouteComponent(() => import('.'), 'MinhaTela'),
   });
   ```

3. Registre a rota na árvore em `src/routes.tsx`.

### Formulários

Use o hook tipado `useZodForm` ([`src/lib/forms/useZodForm.ts`](src/lib/forms/useZodForm.ts)),
que integra React Hook Form com um schema Zod.

Componentes de campo prontos em [`src/components/global/form/`](src/components/global/form):
`inputField`, `select`, `dateField`, `dateTimeField`, `checkbox`, `switch`, `textArea`, `multiSelect`.

Todos aceitam dois modos via discriminated union:

- **Uncontrolled**: espalhe `register('campo')` + passe `errors`.
- **Controlled**: passe `control` + `name` (+ opcional `rules`/`defaultValue`).

Veja [`src/screens/session/login.tsx`](src/screens/session/login.tsx) e a story
`Formulário/Formulário completo` no Storybook como referência.

### Confirmações de ação

Para ações destrutivas (delete) ou irreversíveis (publicar, arquivar), use o `ConfirmDialog` global. O modo **uncontrolled** dispensa `useState` no consumidor — o estado de abertura é gerenciado internamente:

```tsx
import { ConfirmDialog } from '@/components/global/confirmDialog/confirmDialog';
import { Button } from '@/components/global/button/button';

<ConfirmDialog
  title="Excluir registro?"
  description="Esta ação não pode ser desfeita."
  confirmLabel="Excluir"
  destructive
  trigger={<Button variant="destructive">Excluir</Button>}
  onConfirm={async () => {
    await api.delete(`/records/${id}`);
    toast.success('Registro excluído.');
  }}
/>;
```

O componente:

- Abre quando o `trigger` é clicado
- Mantém o dialog aberto enquanto `onConfirm` resolve (botão de confirmação com spinner)
- Fecha automaticamente em sucesso; permanece aberto se `onConfirm` lançar
- Para abrir programaticamente (atalho de teclado, evento externo), use o modo controlled passando `open` + `setOpen` em vez de `trigger`

### Cor da marca e tema

A cor primária do sistema vive em **uma única variável** no topo de [`src/index.css`](src/index.css):

```css
:root {
  --brand: oklch(0.488 0.243 264.376); /* azul atual */
  --brand-foreground: oklch(0.97 0.014 254.604);
}
.dark {
  --brand: oklch(0.424 0.199 265.638); /* mesma marca, tonada */
}
```

`--primary` e `--sidebar-primary` são aliases (`var(--brand)`) — pra trocar a marca em um novo projeto, mude apenas `--brand` (light + dark) e tudo se sincroniza via cascade. Tokens neutros (background, border, muted...) e a paleta de gráficos (`--chart-1..5`) ficam intocados.

### Requisições

Use a instância `api` ([`src/services/api`](src/services/api)) — ela já trata
`baseURL`, cookies (`withCredentials`) e toasts de sucesso/erro via interceptors.
Para dados de servidor, prefira TanStack Query (`useQuery`/`useMutation`) com o
`queryClient` de [`src/lib/queryClient.ts`](src/lib/queryClient.ts).

### Autenticação

A sessão é baseada em cookie. `SessionValidation` valida a sessão antes de
renderizar as rotas protegidas; o usuário fica em `useSessionStore` (Zustand).
O login, o cadastro e a validação são do backend `../server-template`, com
cookie HTTP-only — ver [Modo híbrido](#modo-híbrido).

## Testes

Vitest + Testing Library, ambiente `jsdom`. Arquivos `*.test.ts(x)` em
[`src/tests/`](src/tests), uma pasta por módulo. Setup global em
[`src/tests/setup.ts`](src/tests/setup.ts).

As abstrações globais (`Button`, `Card`, `Empty`, `ConfirmDialog`, `Modal`,
`Switch`, `TextArea`, `InputField`), o `useDataTableQuery`, o
`validateDataTableSearch` e os utilitários puros (`cn`, `useTheme`, helpers
de data e transforms ISO ↔ display) vêm com testes que documentam o
comportamento esperado — use-os como ponto de partida ao estender.

```bash
pnpm test             # roda uma vez
pnpm run test:related # só os afetados pelas mudanças não commitadas
pnpm run test:watch   # modo watch
```

### E2E

Playwright, com os specs em [`e2e/`](e2e): `pnpm run test:e2e`, contra o
`../server-template` real (o analytics tem suíte própria, `pnpm run test:e2e:posthog`,
ver [Analytics](#analytics)). Cobre login e login recusado, sessão ao
recarregar (cookie HTTP-only) e logout, menu por permissão, tempo de
inatividade vindo da configuração da empresa, configurações (gravação em lote,
campo marcado quando o server recusa o valor, recusa da regra entre os prazos) e
a trilha de auditoria (lista, busca, filtros por módulo e por usuário,
paginação, detalhe, a linha do tempo de um usuário) e os usuários (lista e
filtros, ordenação por status, criar, editar, bloquear, excluir, trocar cargo,
a recusa do servidor no toast e o anti-escalonamento), os cargos (lista e
busca, criar e editar com a escrita marcando a leitura do grupo, nome repetido,
copiar, vincular usuário, o vínculo feito na tela de usuários aparecendo no
cargo sem recarregar, excluir e a recusa do cargo com usuários, o
Administrador só leitura, a permissão que o gestor não tem desabilitada, a
cópia recusada pelo anti-escalonamento e o gestor editando o próprio cargo, com
a tela seguindo as permissões novas sem recarregar), Minha conta (editar o
próprio perfil, o tempo acima do limite da empresa recusado no campo, a
confirmação ao trocar de aba com o perfil alterado, trocar a senha e voltar à
original), a home (números e atividade reais, blocos que
somem sem a permissão), a tela de erro por rota (no lugar do conteúdo, com o
menu, e cheia no login; "Tentar novamente" e a troca de tela limpam o erro) e a
edição não salva (sair pelo menu e pelo voltar do
navegador pede confirmação, uma só com dois voltar seguidos, "Sair" pergunta
antes de encerrar a sessão, a nova guia não pede, fechar a aba pede o aviso
nativo, e depois de salvar nada pergunta); em todas, o aviso de demonstração
nas partes que o servidor não atende. O empilhamento
(`pnpm run test:layers`) roda contra o Storybook, sem backend.

Suba o server antes, na pasta dele:

```bash
cd ../server-template
pnpm run db:up      # Postgres do docker compose
pnpm run db:deploy  # migrations
pnpm run db:seed    # admin@admin.com e blocked@admin.com, senha 123123123
pnpm run dev        # http://localhost:8080
```

Depois, na raiz deste frontend:

```bash
pnpm run test:e2e
```

- O Vite sobe sozinho na porta **4173**, que já está no `CORS_ORIGINS` padrão
  do server, e aponta para `VITE_API_URL` do ambiente (padrão
  `http://localhost:8080/api`). Server em outra porta:
  `VITE_API_URL=http://localhost:<porta>/api pnpm run test:e2e`. Vite em outra
  porta: `E2E_PORT=<porta>` aqui e `CORS_ORIGINS` com
  `http://localhost:<porta>` ao subir o server.
- Se a porta já tiver um servidor, ele é reaproveitado só se for o Vite deste
  frontend apontando para a mesma `VITE_API_URL`; outro app na porta (mesmo com
  o mesmo título) ou o `vite preview` deste frontend (que usa a mesma 4173)
  para a suíte antes dos specs, com a mensagem.
- Antes de qualquer requisição, o `globalSetup` recusa uma `VITE_API_URL` cujo
  host não seja `localhost`, `127.0.0.1` ou `::1`: a suíte cria e exclui dado
  pela API e só roda contra um server local (sem flag de escape; ver
  [`docs/testing-guide.md`](docs/testing-guide.md)).
- Antes dos specs, o `globalSetup` confere a porta, `GET /health/ready` e o
  login do admin do seed; se faltar algo, para com a instrução. Depois, entra
  uma vez com o admin e com um gestor que ele mesmo cria (e exclui no fim da
  suíte; o de uma execução interrompida sai no começo da seguinte) e grava as duas sessões em `playwright/.auth/` (fora do git): os specs
  entram com elas pelo `storageState` do Playwright, sem login.
- Os specs criam o que precisam pela API (usuários e cargos com nome de sufixo
  único, configurações da empresa) e desfazem no fim (os cargos que a tela
  criou ou copiou saem pelo sufixo no nome): rodam quantas vezes for
  preciso contra o mesmo banco de desenvolvimento.
- O server aceita 10 logins por minuto por IP, e a suíte usa 7: os 2 do
  `globalSetup` (o admin e o gestor) e 5 dos specs que provam o próprio login
  (a tela, a senha errada, a conta bloqueada, a pessoa sem cargo e a pessoa
  que troca a própria senha). O Node do `globalSetup` e o navegador chegam ao
  server por `127.0.0.1` e dividem o contador. O `globalSetup` lê o limite na
  resposta do login do admin; se sobrarem menos de 6, ou se o login vier
  recusado (429), ele espera a janela reiniciar (até 1 minuto, com o tempo no
  log) e segue. Se o 429 continuar depois da espera, ele para com a mensagem de
  que outro cliente no mesmo IP está gastando o limite (a tela de login aberta,
  outra suíte): pare esse cliente e rode de novo. Rodar de novo logo em seguida
  cabe no limite, sem espera.
