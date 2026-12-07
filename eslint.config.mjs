import tseslint from 'typescript-eslint'

/**
 * Lint exists for the rules that carry product meaning, not style.
 *
 * The colour rule is the reason this file exists: tokens.ts is the ONLY place a
 * hex colour may live. A hardcoded colour silently ignores dark mode, never gets
 * contrast-checked, and is how red leaks into places that are not safety warnings.
 */
const HEX = '^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$'

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '.claude/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      'apps/mobile/ios/**',
      'apps/mobile/android/**',
      'apps/mobile/.expo/**',
      '**/*.config.js',
      '**/*.mjs',
      '**/*.cjs',
      'apps/mobile/metro.config.js',
      'apps/mobile/plugins/**',
      'apps/mobile/scripts/**',
      'tools/**/src/**/*.mjs',
    ],
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: { parser: tseslint.parser },
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      'no-debugger': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true }],
    },
  },
  {
    files: ['apps/mobile/app/**/*.{ts,tsx}', 'apps/mobile/src/**/*.{ts,tsx}'],
    ignores: ['apps/mobile/src/theme/tokens.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: `Literal[value=/${HEX}/]`,
          message: 'Hex colours live only in src/theme/tokens.ts. Use a theme token or PlatformColor.',
        },
      ],
    },
  },
)
