// For more info, see https://github.com/storybookjs/eslint-plugin-storybook#configuration-flat-config-format
import storybook from "eslint-plugin-storybook";

import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import security from 'eslint-plugin-security';
import importPlugin from 'eslint-plugin-import-x';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import { defineConfig, globalIgnores } from 'eslint/config';

// Regras que o texto já tinha e o código derivado violou mesmo assim (lição do
// CobraMelhor, dez/2026): o que dá para checar mecanicamente vira erro de lint.
const restrictedSyntax = [
  {
    // `toLocale*` sem locale usa o do ambiente: passa na máquina pt-BR e quebra no CI.
    selector:
      "CallExpression[callee.property.name=/^toLocale(Date|Time)?String$/][arguments.length=0]",
    message:
      "Passe o locale explícito, ex.: toLocaleString('pt-BR', …), ou use os helpers de lib/format e lib/dateTime. Ver docs/guardrails.md.",
  },
  {
    selector:
      "CallExpression[callee.property.name=/^toLocale(Date|Time)?String$/] > Identifier.arguments[name='undefined']",
    message:
      "'undefined' usa o locale do ambiente. Passe o locale explícito, ex.: toLocaleString('pt-BR', …).",
  },
];

// Só nas telas: menus globais (navUser) navegam no clique de propósito, para fechar
// o menu e respeitar a navegação barrada.
const screenRestrictedSyntax = [
  ...restrictedSyntax,
  {
    // Hyperlink é <a href> (docs/conventions/routes-and-screens.md, regra dura).
    selector:
      "JSXAttribute[name.name='onClick'] CallExpression[callee.name='navigate']",
    message:
      'Navegar no onClick tira do usuário abrir em nova aba e copiar o link. Use o Link global com href (ou Button asChild + Link). Ver docs/conventions/routes-and-screens.md.',
  },
  {
    // Tabela crua foge do cabeçalho, da paginação e do estado vazio padrão.
    selector: "JSXOpeningElement[name.name='table']",
    message:
      'Use DataTable (lista) ou FormTable (coleção editável), nunca <table> crua. Ver docs/conventions/filters-and-tables.md.',
  },
];

export default defineConfig([globalIgnores(['dist', 'storybook-static']), {
  files: ['**/*.{ts,tsx}'],
  extends: [
    js.configs.recommended,
    tseslint.configs.recommended,
    reactHooks.configs.flat.recommended,
    reactRefresh.configs.vite,
  ],
  languageOptions: {
    ecmaVersion: 2022,
    globals: globals.browser,
  },
  plugins: {
    'import-x': importPlugin,
    security,
  },
  rules: {
    'no-restricted-syntax': ['error', ...restrictedSyntax],
    'security/detect-object-injection': 'warn',
    'security/detect-non-literal-regexp': 'warn',
    'security/detect-unsafe-regex': 'warn',
    'react-hooks/exhaustive-deps': 'warn',
    'no-console': ['warn', { allow: ['info', 'error'] }],
    '@typescript-eslint/no-unused-vars': [
      'warn',
      {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        caughtErrorsIgnorePattern: '^_',
      },
    ],
    '@typescript-eslint/no-explicit-any': 'warn',
    'import-x/order': [
      'error',
      {
        groups: [
          'builtin',
          'external',
          'internal',
          'parent',
          'sibling',
          'index',
        ],
        'newlines-between': 'always',
      },
    ],
  },
}, {
  files: ['src/screens/**/*.tsx'],
  rules: {
    'no-restricted-syntax': ['error', ...screenRestrictedSyntax],
  },
}, ...storybook.configs["flat/recommended"]]);
