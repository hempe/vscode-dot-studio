import * as path from 'node:path';
import { defineConfig } from 'vitest/config';
import BalancedSequencer from './scripts/ci/testSequencer.mjs';

const root = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

export default defineConfig({
    resolve: {
        // The extension host's `vscode` exists only inside VS Code: tests mock it per file (`vi.mock('vscode', () => ...)`), and
        // the mock needs a file to stand for it (Jest's `{ virtual: true }`)
        alias: { vscode: path.join(root, 'src/test/unit/testSupport/vscodeModule.ts') },
    },
    test: {
        root,
        environment: 'jsdom',
        // describe/it/expect/vi without an import, as in Jest (and Testing Library's automatic cleanup after each test needs a global afterEach)
        globals: true,
        include: ['src/**/*.{test,spec}.{ts,tsx}'],
        // The Playwright checks (src/test/e2e, run with its run.sh) are no Vitest tests
        exclude: ['**/node_modules/**', 'src/test/e2e/**'],
        setupFiles: ['./vitest.setup.ts'],
        // A HOME and package cache of the run for the workers and every dotnet a test starts: the user's NuGet.Config, packages and
        // tools stay out of reach
        globalSetup: ['./scripts/ci/testHome.js'],
        testTimeout: 30000,
        // `--shard=i/n` (CI's parallel jobs) splits by the files' running times instead of by count (scripts/ci/testShards.js)
        sequence: { sequencer: BalancedSequencer },
        coverage: {
            provider: 'v8',
            include: ['src/**/*.{ts,tsx}'],
            exclude: ['src/**/*.d.ts', 'src/extension.ts', 'src/test/**', 'src/**/*.spec.ts'],
            reportsDirectory: 'coverage',
            reporter: ['text', 'lcov', 'html'],
        },
    },
});
