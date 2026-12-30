// #206: a data-access project that gets EntityFramework (or EF Core) through another package has no PackageReference to it; the
// Entity Framework menu comes from what its last restore resolved (obj/project.assets.json), read again when a restore writes it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type Handler = (uri: { fsPath: string }) => unknown;
const watchers: { pattern: unknown; create: Handler[]; change: Handler[]; remove: Handler[] }[] = [];

vi.mock('vscode', () => {
    const watcher = (pattern: unknown) => {
        const entry = { pattern, create: [] as Handler[], change: [] as Handler[], remove: [] as Handler[] };
        watchers.push(entry);
        const on = (list: Handler[]) => (handler: Handler, thisArg?: unknown) => { list.push(thisArg ? handler.bind(thisArg) : handler); return { dispose: () => undefined }; };
        return { onDidCreate: on(entry.create), onDidChange: on(entry.change), onDidDelete: on(entry.remove), dispose: () => undefined };
    };
    class EventEmitter<T> {
        private listeners: Array<(value: T) => void> = [];
        event = (listener: (value: T) => void) => { this.listeners.push(listener); return { dispose: () => undefined }; };
        fire(value?: T) { this.listeners.forEach(listener => listener(value as T)); }
        dispose() { this.listeners = []; }
    }
    return {
        workspace: { createFileSystemWatcher: vi.fn(watcher), workspaceFolders: [], getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
        EventEmitter,
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (fsPath: string) => ({ fsPath }) },
        commands: { executeCommand: vi.fn() },
    };
});

vi.mock('../../../core/constants', async () => ({
    ...(await vi.importActual<typeof import('../../../core/constants')>('../../../core/constants')),
    isSystemPath: () => false
}));

import { Project } from '../../../core/Project';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';

const DAL = '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net471</TargetFramework>'
    + '<EmbeddedResourceUseDependentUponConvention>true</EmbeddedResourceUseDependentUponConvention></PropertyGroup>'
    + '<ItemGroup><PackageReference Include="Company.Business" Version="2.1.0" /></ItemGroup></Project>';

/** Restore output: Company.Business brings Company.Dal, which brings `transitive` */
function assetsWith(transitive: string, version: string): string {
    return JSON.stringify({
        version: 3,
        targets: {
            '.NETFramework,Version=v4.7.1': {
                'Company.Business/2.1.0': { type: 'package', dependencies: { 'Company.Dal': '2.1.0' } },
                'Company.Dal/2.1.0': { type: 'package', dependencies: { [transitive]: version } },
                [`${transitive}/${version}`]: { type: 'package' },
            },
        },
        project: { frameworks: { net471: { dependencies: { 'Company.Business': { target: 'Package', version: '[2.1.0, )' } } } } },
    });
}

describe('Entity Framework from the restored packages (#206)', () => {
    let dir: string;
    let projectPath: string;
    let assetsPath: string;
    let project: Project | undefined;

    const open = async () => {
        project = new Project(projectPath, { name: 'Dal', path: 'Dal.csproj', guid: 'g', typeGuid: 't' } as never);
        await project.ready;
        return project;
    };
    const assetsWatcher = () => watchers.find(entry => (entry.pattern as { pattern?: string }).pattern === 'obj/project.assets.json');
    // The handlers return the read of project.assets.json they start: awaiting them is waiting for that read (no fixed number of ticks)
    const fire = async (list: Handler[]) => { await Promise.all(list.map(handler => handler({ fsPath: assetsPath }))); };

    beforeEach(() => {
        watchers.length = 0;
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-restored-ef-')));
        projectPath = path.join(dir, 'Dal.csproj');
        assetsPath = path.join(dir, 'obj', 'project.assets.json');
        fs.writeFileSync(projectPath, DAL);
    });

    afterEach(() => {
        project?.dispose();
        project = undefined;
        fs.rmSync(dir, { recursive: true, force: true });
        vi.restoreAllMocks();
    });

    it('a restored project that gets EntityFramework through a company package uses EF6', async () => {
        fs.mkdirSync(path.dirname(assetsPath));
        fs.writeFileSync(assetsPath, assetsWith('EntityFramework', '6.5.1'));
        const dal = await open();
        expect(dal.usesEntityFramework6).toBe(true);
        expect(dal.usesEntityFramework).toBe(false);
    });

    it('and one that gets EF Core through a package uses EF Core', async () => {
        fs.mkdirSync(path.dirname(assetsPath));
        fs.writeFileSync(assetsPath, assetsWith('Microsoft.EntityFrameworkCore', '9.0.4'));
        const dal = await open();
        expect(dal.usesEntityFramework).toBe(true);
        expect(dal.usesEntityFramework6).toBe(false);
    });

    it('before the first restore only the project file counts; the restore that writes project.assets.json shows the menu', async () => {
        const dal = await open();
        expect(dal.usesEntityFramework6).toBe(false);
        let changes = 0;
        dal.onDidChange(() => changes++);

        fs.mkdirSync(path.dirname(assetsPath));
        fs.writeFileSync(assetsPath, assetsWith('EntityFramework', '6.5.1'));
        await fire(assetsWatcher()!.create);
        expect(dal.usesEntityFramework6).toBe(true);
        expect(changes).toBe(1);

        // A restore that changes nothing for Entity Framework does not refresh the tree
        fs.writeFileSync(assetsPath, assetsWith('EntityFramework', '6.5.1'));
        await fire(assetsWatcher()!.change);
        expect(changes).toBe(1);
    });

    it('a restore without it (the package was removed) or a deleted obj folder takes the menu away again', async () => {
        fs.mkdirSync(path.dirname(assetsPath));
        fs.writeFileSync(assetsPath, assetsWith('EntityFramework', '6.5.1'));
        const dal = await open();
        expect(dal.usesEntityFramework6).toBe(true);

        fs.writeFileSync(assetsPath, assetsWith('Newtonsoft.Json', '13.0.3'));
        await fire(assetsWatcher()!.change);
        expect(dal.usesEntityFramework6).toBe(false);

        fs.writeFileSync(assetsPath, assetsWith('EntityFramework', '6.5.1'));
        await fire(assetsWatcher()!.change);
        expect(dal.usesEntityFramework6).toBe(true);
        fs.rmSync(path.dirname(assetsPath), { recursive: true, force: true });
        await fire(assetsWatcher()!.remove);
        expect(dal.usesEntityFramework6).toBe(false);
    });

    it('a direct reference still counts without a restore', async () => {
        fs.writeFileSync(projectPath, DAL.replace('Company.Business" Version="2.1.0"', 'EntityFramework" Version="6.5.1"'));
        const dal = await open();
        expect(dal.usesEntityFramework6).toBe(true);
    });

    it('a project.assets.json still empty (a restore writing it) is read again when its content arrives', async () => {
        fs.mkdirSync(path.dirname(assetsPath));
        fs.writeFileSync(assetsPath, '');
        const dal = await open();
        expect(dal.usesEntityFramework6).toBe(false);
        fs.writeFileSync(assetsPath, assetsWith('EntityFramework', '6.5.1'));
        await fire(assetsWatcher()!.change);
        expect(dal.usesEntityFramework6).toBe(true);
    });
});
