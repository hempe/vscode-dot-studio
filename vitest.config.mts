import * as path from 'node:path';
import { defineConfig } from 'vitest/config';
import BalancedSequencer from './scripts/ci/testSequencer.mjs';

const root = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

/**
 * The extension's lazy `require('vscode')` (core/i18n.ts: in English where no `vscode` is there) as an import: Node's require,
 * which Vitest leaves in a module, would not see the test file's `vi.mock('vscode', ...)` (Jest's require did). Without a mock
 * the import gets the empty stand-in below, so the messages stay English as before.
 */
const vscodeRequireAsImport = {
    name: 'vscode-require-as-import',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
        if (!id.includes('/src/') || id.includes('/node_modules/') || !code.includes("require('vscode')")) {
            return null;
        }
        // A missing member reads as undefined, as Jest's mocks gave it (a Vitest mock throws for a name its factory does not return)
        // (on the first line, so that the module's line numbers stay)
        const header = "import * as __vscodeModule from 'vscode'; "
            + 'const __vscodeForRequire = new Proxy({}, { get: (_target, key) => { try { return (__vscodeModule as any)[key]; } catch { return undefined; } } }); ';
        return { code: header + code.replaceAll("require('vscode')", '__vscodeForRequire'), map: null };
    },
};

export default defineConfig({
    plugins: [vscodeRequireAsImport],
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
        // Jest gave hooks (beforeAll's dotnet build) the test timeout; Vitest's own default would be 10 s
        hookTimeout: 30000,
        // As Jest: worker processes that run one test file at a time, each in a fresh VM context. 'forks' (a new process per file)
        // took about 1.5 times as long here (2026-12-24: 145 s and 172 s against 84-107 s). A test that times out ends the
        // processes of its worker (vitest.setup.ts), which are then only its own
        pool: 'vmForks',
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
