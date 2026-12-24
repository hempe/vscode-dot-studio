module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'jsdom',
  roots: ['<rootDir>/src'],
  testMatch: [
    '**/__tests__/**/*.ts',
    '**/?(*.)+(spec|test).ts',
    '**/__tests__/**/*.tsx',
    '**/?(*.)+(spec|test).tsx'
  ],
  // The Playwright checks (src/test/e2e, run with its run.sh) are no Jest tests; their own node_modules stays out of the module map
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/src/test/e2e/'],
  modulePathIgnorePatterns: ['<rootDir>/src/test/e2e/'],
  // Transpile only, no type check per test file: `npm run typecheck` checks the tests too (tsconfig.json covers src/), and the
  // type check made every file start a TypeScript program of its imports (about a fifth of a run without cache, as in CI)
  transform: {
    '^.+\\.(ts|tsx)$': ['ts-jest', { tsconfig: { isolatedModules: true } }],
  },
  // `--shard=i/n` (CI's parallel jobs) splits by the files' running times instead of by count (scripts/ci/jestSequencer.js)
  testSequencer: '<rootDir>/scripts/ci/jestSequencer.js',
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
  collectCoverageFrom: [
    'src/**/*.ts',
    'src/**/*.tsx',
    '!src/**/*.d.ts',
    '!src/extension.ts', // VS Code extension entry point
  ],
  coverageDirectory: 'coverage',
  coverageReporters: ['text', 'lcov', 'html'],
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
  // A HOME and package cache of the run for the workers and every dotnet a test starts: the user's NuGet.Config, packages and tools stay out of reach
  globalSetup: '<rootDir>/scripts/ci/jestHome.js',
  testTimeout: 30000,
};