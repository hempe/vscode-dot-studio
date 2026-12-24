// `npm run test:fast`: the tests without the ones that run the real dotnet CLI or MSBuild (see
// src/test/unit/testSupport/dotnet.ts). `npm test` and CI run all of them.
import { defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config.mts';

// Vitest's workers inherit the environment of this process: `withDotnet` tests skip themselves
process.env.SHINOBI_TEST_FAST = '1';

export default mergeConfig(base, defineConfig({
    test: {
        exclude: ['**/*.{msbuild,dotnet}.test.{ts,tsx}'],
    },
}));
