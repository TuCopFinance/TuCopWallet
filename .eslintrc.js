// Screens take colors and font sizes from src/styles only (docs/BUILD.md section 4).
// Icons and images are drawings and keep their own colors.
// Files below still break the rule. Shrink this list; never add to it.
const STYLE_TOKEN_ALLOWLIST = [
  './src/components/BalanceBlock.tsx',
  './src/components/MoneyTile.tsx',
  './src/components/NumberKeypad.tsx',
  './src/qrcode/StyledQRGen.tsx',
  './src/tucopramp/PickerModal.tsx',
]

module.exports = {
  extends: ['@valora/eslint-config-typescript'],
  plugins: ['@jambit/typed-redux-saga', 'jsx-expressions'],
  parserOptions: {
    project: './tsconfig.eslint.json',
  },
  ignorePatterns: ['**/__mocks__/**', '**/lcov-report/**', 'vendor', '.bundle'],
  rules: {
    // Maybe move it to @valora/eslint-config-typescript?
    'jest/valid-title': ['error', { ignoreTypeOfDescribeName: true }],
    'no-console': ['error', { allow: [''] }],
    '@jambit/typed-redux-saga/delegate-effects': 'error',
  },
  overrides: [
    {
      files: ['./**/*.ts', './**/*.tsx'],
      excludedFiles: ['./**/*.test.ts', './**/*.test.tsx'],
      rules: {
        '@jambit/typed-redux-saga/use-typed-effects': 'error',
        'jsx-expressions/strict-logical-expressions': 'error',
      },
    },
    {
      files: ['./src/**/*.ts', './src/**/*.tsx'],
      excludedFiles: [
        './**/*.test.ts',
        './**/*.test.tsx',
        './src/styles/**',
        './src/icons/**',
        './src/images/**',
        ...STYLE_TOKEN_ALLOWLIST,
      ],
      rules: {
        'no-restricted-syntax': [
          'error',
          'ForInStatement',
          {
            selector: 'Literal[value=/^#[0-9a-fA-F]{3,8}$/]',
            message: 'Use a color from src/styles/colors instead of a hex value.',
          },
          {
            selector: "Property[key.name='fontSize'] > Literal",
            message: 'Use typeScale from src/styles/fonts instead of a raw fontSize.',
          },
        ],
      },
    },
  ],
}
