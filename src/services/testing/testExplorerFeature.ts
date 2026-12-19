import type * as vscode from 'vscode';
import { TestExplorer } from './testExplorer';
import { defaultCoverageDeps } from './codeCoverage/coverageDeps';

/** The durations of the last test runs, for the time estimate in the status bar */
const DURATIONS_KEY = 'shinobi.tests.durations';

/** The Test Explorer (the testing chunk, src/features/loaders.ts), with the durations kept in the workspace state */
export function createTestExplorer(workspaceState: vscode.Memento): TestExplorer {
    return new TestExplorer({
        durations: { get: () => workspaceState.get(DURATIONS_KEY), update: value => workspaceState.update(DURATIONS_KEY, value) },
        coverage: defaultCoverageDeps,
    });
}
