// dotnet.defaultSolution is a window setting of the C# extension: written at workspace level (per folder it refuses, found in the real
// VS Code 2026-12-08), relative in a single-folder window, absolute in a multi-root workspace
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as path from 'path';

const mockConfig = { value: '' as string | undefined, writes: [] as [string, unknown, unknown][], folders: [] as { uri: { fsPath: string } }[] };
vi.mock('vscode', () => ({
    workspace: {
        get workspaceFolders() { return mockConfig.folders; },
        getConfiguration: () => ({
            get: (_key: string, fallback: string) => mockConfig.value ?? fallback,
            update: async (key: string, value: unknown, target: unknown) => { mockConfig.writes.push([key, value, target]); },
        }),
    },
    ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
    extensions: { getExtension: () => undefined },
    window: {},
    commands: {},
    Uri: { file: (p: string) => ({ fsPath: p }) },
}), { virtual: true });

import { readDefaultSolution, writeDefaultSolution } from '../../../../services/shared/languageServerSolutionVsCode';

const repo = path.resolve('/repo');

describe('dotnet.defaultSolution', () => {
    beforeEach(() => Object.assign(mockConfig, { value: '', writes: [], folders: [{ uri: { fsPath: repo } }] }));

    it('a single folder: written to the workspace, relative', async () => {
        await writeDefaultSolution(repo, '.vs/Contoso/Contoso.slnf');
        expect(mockConfig.writes).toEqual([['defaultSolution', '.vs/Contoso/Contoso.slnf', 2]]);
    });

    it('a multi-root workspace: absolute (the C# extension joins relative values with every folder)', async () => {
        mockConfig.folders.push({ uri: { fsPath: path.resolve('/other') } });
        await writeDefaultSolution(repo, 'src/App.sln');
        expect(mockConfig.writes).toEqual([['defaultSolution', path.join(repo, 'src/App.sln'), 2]]);
    });

    it('removing it writes undefined', async () => {
        await writeDefaultSolution(repo, undefined);
        expect(mockConfig.writes).toEqual([['defaultSolution', undefined, 2]]);
    });

    it('reads an absolute value inside the folder back as relative, so it compares with what is wanted', () => {
        mockConfig.value = path.join(repo, '.vs', 'Contoso', 'Contoso.slnf');
        expect(readDefaultSolution(repo)).toBe('.vs/Contoso/Contoso.slnf');
        mockConfig.value = 'src/App.sln';
        expect(readDefaultSolution(repo)).toBe('src/App.sln');
    });
});
