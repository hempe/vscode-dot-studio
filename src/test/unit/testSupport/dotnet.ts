import { describe, test } from "vitest";
import { spawnSync } from 'child_process';

/**
 * Tests that run the real dotnet CLI or MSBuild. A whole file of them is named `*.dotnet.test.ts` or
 * `*.msbuild.test.ts`; single ones in a file of fast tests use `withDotnet` from here. `npm run test:fast`
 * (`vitest.fast.config.mts`) leaves both out: it skips the named files and sets `SHINOBI_TEST_FAST=1`, which skips
 * `withDotnet` tests. `npm test` and CI run all of them. `build/dotnetTestNames.test.ts` checks that no other test file
 * starts dotnet on its own.
 */
export const fastRun = process.env.SHINOBI_TEST_FAST === '1';

/** `dotnet` can run here and this is not the fast run */
export const hasDotnet = !fastRun && spawnSync('dotnet', ['--version']).status === 0;

/** `test`, or `test.skip` without dotnet or in the fast run */
export const withDotnet = (hasDotnet ? test : test.skip) as typeof test;

/** `describe`, or `describe.skip` without dotnet or in the fast run */
export const describeWithDotnet = (hasDotnet ? describe : describe.skip) as typeof describe;
