// The features' commands (src/activation/contributions/): registered from one registry instead of by hand in activate() (plan step 7).
// Each command is in package.json and belongs to one feature; handlers get their dependencies handed in, so they can be called here.
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import * as fs from 'fs';
import * as path from 'path';

const mockRegistered = new Map<string, (...args: unknown[]) => unknown>();
const mockPick = vi.fn();
const mockExecuted: unknown[][] = [];
vi.mock('vscode', () => ({
    commands: {
        registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
            mockRegistered.set(id, handler);
            return { dispose: () => mockRegistered.delete(id) };
        },
        executeCommand: async (...args: unknown[]) => { mockExecuted.push(args); },
    },
    window: { showQuickPick: (...args: unknown[]) => mockPick(...args) },
    QuickPickItemKind: { Separator: -1 },
    workspace: {},
}));
const mockBuild = vi.hoisted(() => ({ active: 'Debug', activePlatform: 'Any CPU', available: ['Debug', 'Release'], availablePlatforms: ['Any CPU', 'x64'], set: vi.fn(), setPlatform: vi.fn() }));
vi.mock('../../../services/build/buildConfiguration', () => ({ BuildConfiguration: mockBuild }));

import { featureCommands, registerFeatureCommands } from '../../../activation/contributions';
import type { CommandDeps } from '../../../activation/contributions/types';

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../../package.json'), 'utf8'));
const manifestCommands = new Set<string>(manifest.contributes.commands.map((entry: { command: string }) => entry.command));
const contributed = Object.entries(featureCommands).flatMap(([feature, commands]) => Object.keys(commands).map(command => ({ feature, command })));

function fakeDeps() {
    const testExplorer = { refresh: vi.fn(), runTestsAt: vi.fn() };
    return {
        testExplorer,
        deps: {
            context: { globalState: {} },
            solutionExplorer: { collapseAll: vi.fn(), refresh: vi.fn(), toggleShowAllFiles: vi.fn() },
            errorList: { showScope: vi.fn() },
            frameworkDropdown: {},
            testExplorer: async () => testExplorer,
            nugetEditorProvider: vi.fn(async () => undefined),
            rootOf: () => undefined,
        } as unknown as CommandDeps,
    };
}

beforeEach(() => {
    mockRegistered.clear();
    mockExecuted.length = 0;
    vi.clearAllMocks();
});

describe('the registry', () => {
    it('lists each command once, in one feature', () => {
        const commands = contributed.map(entry => entry.command);
        expect(commands.filter((command, index) => commands.indexOf(command) !== index)).toEqual([]);
    });

    it('every command is in package.json (the internal ones are called by the extension itself)', () => {
        expect(contributed.filter(({ command }) => !manifestCommands.has(command) && !command.startsWith('shinobi.internal.'))).toEqual([]);
    });

    it('names features of features.json (a change selects that feature\'s tests)', () => {
        const map = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../../features.json'), 'utf8'));
        expect(Object.keys(featureCommands).filter(feature => !(feature in map.features))).toEqual([]);
    });

    it('registers every command, with the disposables for the caller', () => {
        const disposables = registerFeatureCommands(fakeDeps().deps);
        expect([...mockRegistered.keys()].sort()).toEqual(contributed.map(entry => entry.command).sort());
        disposables.forEach(disposable => disposable.dispose());
        expect(mockRegistered.size).toBe(0);
    });
});

describe('commands with their dependencies handed in', () => {
    it('the toolbar acts on the Solution Explorer it was given', async () => {
        const { deps } = fakeDeps();
        registerFeatureCommands(deps);
        await mockRegistered.get('shinobi.solution.collapseAll')!();
        await mockRegistered.get('shinobi.internal.refreshSolution')!();
        expect(deps.solutionExplorer.collapseAll).toHaveBeenCalled();
        expect(deps.solutionExplorer.refresh).toHaveBeenCalled();
    });

    it('the tests: refreshed and run through the Test Explorer, loaded on the first call', async () => {
        const { deps, testExplorer } = fakeDeps();
        registerFeatureCommands(deps);
        await mockRegistered.get('shinobi.internal.refreshTests')!();
        await mockRegistered.get('shinobi.internal.runTests')!('/repo/Tests/UnitTest1.cs', true);
        expect(testExplorer.refresh).toHaveBeenCalledWith(false);
        expect(testExplorer.runTestsAt).toHaveBeenCalledWith('/repo/Tests/UnitTest1.cs', true);
    });

    it('Getting Started opens the extension\'s walkthrough on the Welcome page', async () => {
        registerFeatureCommands(fakeDeps().deps);
        await mockRegistered.get('shinobi.gettingStarted')!();
        expect(mockExecuted).toEqual([['workbench.action.openWalkthrough', 'shinobi.dotnet-studio#gettingStarted', false]]);
    });

    it('the NuGet manager waits for its editor provider before it opens', async () => {
        const { deps } = fakeDeps();
        (deps.nugetEditorProvider as Mock).mockRejectedValue(new Error('no provider'));
        registerFeatureCommands(deps);
        await expect(mockRegistered.get('shinobi.openNuGetManager')!('/repo/App/App.csproj')).rejects.toThrow('no provider');
    });

    it('the configuration menu: a configuration, a platform or a command', async () => {
        registerFeatureCommands(fakeDeps().deps);
        const menu = mockRegistered.get('shinobi.solution.configurationMenu')!;
        mockPick.mockResolvedValueOnce({ run: 'configuration:Release' });
        await menu();
        expect(mockBuild.set).toHaveBeenCalledWith('Release');
        mockPick.mockResolvedValueOnce({ run: 'platform:x64' });
        await menu();
        expect(mockBuild.setPlatform).toHaveBeenCalledWith('x64');
        mockPick.mockResolvedValueOnce({ run: 'command:shinobi.configurationManager.open' });
        await menu();
        expect(mockExecuted).toContainEqual(['shinobi.configurationManager.open']);
        // The platforms show only when there is more than one
        const items = mockPick.mock.calls[0][0] as { label: string; run?: string }[];
        expect(items.map(item => item.run).filter(Boolean)).toEqual([
            'configuration:Debug', 'configuration:Release', 'platform:Any CPU', 'platform:x64',
            'command:shinobi.solution.selectStartupProfile', 'command:shinobi.configurationManager.open',
        ]);
    });
});
