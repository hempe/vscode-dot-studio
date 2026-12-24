import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const watcher = () => ({ onDidChange: vi.fn(), onDidCreate: vi.fn(), onDidDelete: vi.fn(), dispose: vi.fn() });
const env = { roots: [] as string[], projects: [] as { projectPath: string; reevaluateItems?: jest.Mock }[], open: true, solutionChanged: [] as (() => void)[] };
vi.mock('vscode', () => ({
    workspace: {
        createFileSystemWatcher: vi.fn(() => watcher()),
        get workspaceFolders() { return env.roots.map(fsPath => ({ uri: { fsPath } })); },
    },
    RelativePattern: class { constructor(public base: string, public pattern: string) { } },
}), { virtual: true });
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: {
        getActiveSolution: () => env.open ? { projects: new Map(env.projects.map(project => [project.projectPath, project])) } : undefined,
        onDidChangeActiveSolution: (listener: () => void) => { env.solutionChanged.push(listener); return { dispose: vi.fn() }; },
    },
}));

import * as vscode from 'vscode';
import { changedFiles, Stamp, watchPlan } from '../../../../services/nuget/centralPackageWatch';
import { CentralPackageWatchers, reevaluateProjectsUsing } from '../../../../services/nuget/centralPackageWatchers';
import { ProjectItemsService } from '../../../../services/project/items/projectItemsService';
import { parseMsbuildPackages } from '../../../../services/nuget/centralPackages';
import { applyPackageEdits } from '../../../../services/nuget/centralPackageFiles';

describe('watchPlan', () => {
    const root = path.resolve('/work/repo');
    test('imported props files inside the workspace get a watcher; Directory.Packages.props has one already; outside ones are re-checked', () => {
        const files = [
            path.join(root, 'Directory.Packages.props'),
            path.join(root, 'build', 'Versions.props'),
            path.join(root, 'build', 'Versions.props'),
            path.resolve('/shared/Company.Packages.props'),
        ];
        expect(watchPlan(files, [root])).toEqual({
            watch: [path.join(root, 'build', 'Versions.props')],
            outside: [path.resolve('/shared/Company.Packages.props')],
        });
    });
});

describe('changedFiles', () => {
    let dir: string;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpm-watch-')); });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    test('a file seen the first time is no change; an edit and a deletion are', () => {
        const file = path.join(dir, 'Company.Packages.props');
        fs.writeFileSync(file, '<Project />');
        const stamps = new Map<string, Stamp>();
        expect(changedFiles([file], stamps)).toEqual([]);
        expect(changedFiles([file], stamps)).toEqual([]);
        fs.writeFileSync(file, '<Project>\n</Project>\n');
        expect(changedFiles([file], stamps)).toEqual([file]);
        fs.rmSync(file);
        expect(changedFiles([file], stamps)).toEqual([file]);
    });
});

describe('CentralPackageWatchers', () => {
    let dir: string;
    let outside: string;
    let listener: () => void;
    let packages: Map<string, ReturnType<typeof parseMsbuildPackages>>;

    beforeEach(() => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cpm-watchers-')));
        outside = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cpm-outside-')));
        env.roots = [dir];
        env.projects = [{ projectPath: path.join(dir, 'App', 'App.csproj') }];
        env.open = true;
        env.solutionChanged = [];
        packages = new Map();
        vi.spyOn(ProjectItemsService.instance, 'onDidEvaluate').mockImplementation(callback => { listener = () => callback(''); return { dispose: vi.fn() }; });
        vi.spyOn(ProjectItemsService.instance, 'packages').mockImplementation(projectPath => packages.get(projectPath));
        (vscode.workspace.createFileSystemWatcher as jest.Mock).mockClear();
    });
    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
        fs.rmSync(outside, { recursive: true, force: true });
        vi.restoreAllMocks();
    });

    const evaluated = (...files: string[]) => {
        packages.set(env.projects[0].projectPath, parseMsbuildPackages(JSON.stringify({
            Properties: { ManagePackageVersionsCentrally: 'true', DirectoryPackagesPropsPath: path.join(dir, 'Directory.Packages.props') },
            Items: { PackageVersion: files.map((file, index) => ({ Identity: `P${index}`, Version: '1.0.0', DefiningProjectFullPath: file })) },
        }), env.projects[0].projectPath));
        listener();
    };

    test('an imported props file gets a watcher, which goes when no project uses the file any more', () => {
        const watchers = new CentralPackageWatchers(vi.fn());
        evaluated(path.join(dir, 'Directory.Packages.props'), path.join(dir, 'build', 'Versions.props'));
        const created = (vscode.workspace.createFileSystemWatcher as jest.Mock).mock.results;
        expect(created).toHaveLength(1);
        expect((vscode.workspace.createFileSystemWatcher as jest.Mock).mock.calls[0][0]).toEqual({ base: path.join(dir, 'build'), pattern: 'Versions.props' });
        evaluated(path.join(dir, 'Directory.Packages.props'));
        expect(created[0].value.dispose).toHaveBeenCalled();
        watchers.dispose();
    });

    test('a props file outside the workspace: recheck evaluates again only after it changed', async () => {
        const file = path.join(outside, 'Company.Packages.props');
        fs.writeFileSync(file, '<Project />');
        const reevaluate = vi.fn().mockResolvedValue(undefined);
        const watchers = new CentralPackageWatchers(reevaluate);
        evaluated(file);
        await watchers.recheck();
        expect(reevaluate).not.toHaveBeenCalled();
        fs.writeFileSync(file, '<Project>\n  <ItemGroup />\n</Project>\n');
        await watchers.recheck();
        expect(reevaluate).toHaveBeenCalledTimes(1);
        expect(reevaluate).toHaveBeenCalledWith([file]);
        watchers.dispose();
    });

    const createdWatchers = () => (vscode.workspace.createFileSystemWatcher as jest.Mock).mock;

    test('a change seen by a watcher evaluates again the projects that use the changed file', () => {
        const reevaluate = vi.fn().mockResolvedValue(undefined);
        const watchers = new CentralPackageWatchers(reevaluate);
        const versions = path.join(dir, 'build', 'Versions.props');
        evaluated(versions);
        const created = createdWatchers().results[0].value;
        for (const event of [created.onDidChange, created.onDidCreate, created.onDidDelete]) {
            event.mock.calls[0][0]({ fsPath: versions });
        }
        expect(reevaluate.mock.calls).toEqual([[[versions]], [[versions]], [[versions]]]);
        watchers.dispose();
    });

    const writeVersions = (file: string) => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, '<Project>\n  <ItemGroup>\n    <PackageVersion Include="Serilog" Version="3.1.1" />\n  </ItemGroup>\n</Project>\n');
    };

    test('the watcher event of a file the NuGet manager wrote does not evaluate (the manager does, after the restore); a later edit does', async () => {
        const versions = path.join(dir, 'build', 'Versions.props');
        writeVersions(versions);
        const reevaluate = vi.fn().mockResolvedValue(undefined);
        const watchers = new CentralPackageWatchers(reevaluate);
        evaluated(versions);
        const onDidChange = createdWatchers().results[0].value.onDidChange.mock.calls[0][0];
        await applyPackageEdits([{ kind: 'setPackageVersion', file: versions, id: 'Serilog', version: '4.0.0' }]);
        onDidChange({ fsPath: versions });
        expect(reevaluate).not.toHaveBeenCalled();
        fs.writeFileSync(versions, fs.readFileSync(versions, 'utf8').replace('4.0.0', '4.10.0'));
        onDidChange({ fsPath: versions });
        expect(reevaluate).toHaveBeenCalledTimes(1);
        watchers.dispose();
    });

    test('recheck leaves out a props file outside the workspace that the NuGet manager wrote', async () => {
        const file = path.join(outside, 'Company.Packages.props');
        writeVersions(file);
        const reevaluate = vi.fn().mockResolvedValue(undefined);
        const watchers = new CentralPackageWatchers(reevaluate);
        evaluated(file);
        await applyPackageEdits([{ kind: 'setPackageVersion', file, id: 'Serilog', version: '4.0.0' }]);
        await watchers.recheck();
        expect(reevaluate).not.toHaveBeenCalled();
        watchers.dispose();
    });

    test('a file Directory.Packages.props imports that defines only properties is watched too; outside the workspace it is re-checked', async () => {
        fs.writeFileSync(path.join(dir, 'Directory.Packages.props'),
            `<Project>\n  <Import Project="build/Versions.props" />\n  <Import Project="${path.join(outside, 'Company.props')}" />\n</Project>\n`);
        fs.mkdirSync(path.join(dir, 'build'));
        fs.writeFileSync(path.join(dir, 'build', 'Versions.props'), '<Project><PropertyGroup><SerilogVersion>3.1.1</SerilogVersion></PropertyGroup></Project>');
        const company = path.join(outside, 'Company.props');
        fs.writeFileSync(company, '<Project />');
        const reevaluate = vi.fn().mockResolvedValue(undefined);
        const watchers = new CentralPackageWatchers(reevaluate);
        evaluated(path.join(dir, 'Directory.Packages.props'));
        expect(createdWatchers().calls.map(call => call[0])).toEqual([{ base: path.join(dir, 'build'), pattern: 'Versions.props' }]);
        await watchers.recheck();
        expect(reevaluate).not.toHaveBeenCalled();
        fs.writeFileSync(company, '<Project>\n  <PropertyGroup />\n</Project>\n');
        await watchers.recheck();
        expect(reevaluate).toHaveBeenCalledTimes(1);
        watchers.dispose();
    });

    test('closing the solution drops the watchers', () => {
        const watchers = new CentralPackageWatchers(vi.fn());
        evaluated(path.join(dir, 'build', 'Versions.props'));
        const created = createdWatchers().results[0].value;
        env.open = false;
        env.solutionChanged.forEach(listener => listener());
        expect(created.dispose).toHaveBeenCalled();
        watchers.dispose();
    });
});

describe('reevaluateProjectsUsing (#59)', () => {
    afterEach(() => vi.restoreAllMocks());

    test('evaluates again only the projects of the solution the changed files apply to', async () => {
        const root = path.resolve('/work/two-solutions');
        const app = { projectPath: path.join(root, 'One', 'App', 'App.csproj'), reevaluateItems: vi.fn().mockResolvedValue(undefined) };
        const lib = { projectPath: path.join(root, 'Two', 'Lib', 'Lib.csproj'), reevaluateItems: vi.fn().mockResolvedValue(undefined) };
        env.projects = [app, lib];
        env.open = true;
        const propsOf = (project: { projectPath: string }) => path.join(path.dirname(path.dirname(project.projectPath)), 'Directory.Packages.props');
        vi.spyOn(ProjectItemsService.instance, 'packages').mockImplementation(projectPath => parseMsbuildPackages(JSON.stringify({
            Properties: { ManagePackageVersionsCentrally: 'true', DirectoryPackagesPropsPath: propsOf({ projectPath }) },
            Items: {},
        }), projectPath));
        await reevaluateProjectsUsing([propsOf(app)]);
        expect(app.reevaluateItems).toHaveBeenCalledTimes(1);
        expect(lib.reevaluateItems).not.toHaveBeenCalled();
    });
});
