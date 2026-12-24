import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', () => ({}), { virtual: true });

const env = { projectPath: '', directChildren: [] as any[] };
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: {
        getActiveSolution: () => ({
            getActiveFramework: () => null,
            getProject: () => ({ frameworks: ['net10.0'], getDependenciesByCategory: () => env.directChildren }),
        }),
    },
}));

import { waitFor } from '@testing-library/react';
import { packageChildren, setPackageUpdateNotes } from '../../../../services/nuget/packageNodes';
import { PackageUpdateNotes } from '../../../../services/nuget/packageUpdateNotes';
import { NodeIdService } from '../../../../services/solution/nodeIdService';

describe('packageChildren (packages under Dependencies expand like Visual Studio)', () => {
    let root: string;

    beforeEach(() => {
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'package-nodes-')));
        env.projectPath = path.join(root, 'Web.csproj');
        fs.mkdirSync(path.join(root, 'obj'));
        fs.writeFileSync(path.join(root, 'obj', 'project.assets.json'), JSON.stringify({
            targets: {
                'net10.0': {
                    'Microsoft.EntityFrameworkCore.Sqlite/10.0.13': { type: 'package', dependencies: { 'Microsoft.Data.Sqlite.Core': '10.0.13', 'SQLitePCLRaw.core': '2.1.13' } },
                    'Microsoft.Data.Sqlite.Core/10.0.13': { type: 'package', dependencies: { 'SQLitePCLRaw.core': '2.1.13' } },
                    'SQLitePCLRaw.core/2.1.13': { type: 'package' },
                    'Riok.Mapperly/4.3.1': { type: 'package' },
                },
            },
            project: { frameworks: { 'net10.0': { dependencies: { 'Microsoft.EntityFrameworkCore.Sqlite': {}, 'Riok.Mapperly': {} } } } },
        }));
        env.directChildren = ['Microsoft.EntityFrameworkCore.Sqlite', 'Riok.Mapperly'].map(name => ({
            type: 'dependency',
            name,
            nodeId: NodeIdService.generateDependencyId(env.projectPath, 'packages', name, undefined),
            hasChildren: false,
        }));
    });

    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    const names = (children: any[] | undefined) => children?.map(child => `${child.name}${child.hasChildren ? ' ▸' : ''}`);

    it('marks the packages that have dependencies as expandable', () => {
        const packages = packageChildren(NodeIdService.parse(NodeIdService.generateDependencyCategoryId(env.projectPath, 'packages')));
        expect(names(packages)).toEqual(['Microsoft.EntityFrameworkCore.Sqlite ▸', 'Riok.Mapperly']);
    });

    it('expands a package to its dependencies, and those further, with resolved versions', () => {
        const sqlite = packageChildren(NodeIdService.parse(env.directChildren[0].nodeId))!;
        expect(names(sqlite)).toEqual(['Microsoft.Data.Sqlite.Core (10.0.13) ▸', 'SQLitePCLRaw.core (2.1.13)']);
        expect(sqlite.map(child => child.type)).toEqual(['transitivePackage', 'transitivePackage']);

        const core = packageChildren(NodeIdService.parse(sqlite[0].nodeId))!;
        expect(names(core)).toEqual(['SQLitePCLRaw.core (2.1.13)']);
        // The same package under another parent is another node
        expect(core[0].nodeId).not.toBe(sqlite[1].nodeId);
    });

    it('notes a newer version next to a package once it is known (the Updates tab\'s answer)', async () => {
        const notes = new PackageUpdateNotes(() => true, async () => [{ id: 'Riok.Mapperly', latest: '4.4.0' }]);
        setPackageUpdateNotes(notes);
        try {
            const packages = () => packageChildren(NodeIdService.parse(NodeIdService.generateDependencyCategoryId(env.projectPath, 'packages')))!;
            expect(packages().map(child => child.newerVersion)).toEqual([undefined, undefined]);
            await waitFor(() => expect(packages().map(child => `${child.name}:${child.newerVersion ?? '-'}`)).toEqual(['Microsoft.EntityFrameworkCore.Sqlite:-', 'Riok.Mapperly:4.4.0']));
        } finally {
            setPackageUpdateNotes(undefined);
        }
    });

    it('leaves other nodes alone', () => {
        expect(packageChildren(NodeIdService.parse(NodeIdService.generateDependencyCategoryId(env.projectPath, 'assemblies')))).toBeUndefined();
        expect(packageChildren(NodeIdService.parse(NodeIdService.generateFolderId(root)))).toBeUndefined();
    });

    it('has nothing to expand before the first restore', () => {
        fs.rmSync(path.join(root, 'obj'), { recursive: true });
        const packages = packageChildren(NodeIdService.parse(NodeIdService.generateDependencyCategoryId(env.projectPath, 'packages')));
        expect(names(packages)).toEqual(['Microsoft.EntityFrameworkCore.Sqlite', 'Riok.Mapperly']);
    });
});

describe('project references under Dependencies > Projects expand into their dependencies, as in Visual Studio', () => {
    let root: string;
    const projectIds = (names: string[]) => names.map(name => ({ type: 'dependency', name, nodeId: NodeIdService.generateDependencyId(env.projectPath, 'projects', name), hasChildren: false }));

    beforeEach(() => {
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'project-nodes-')));
        env.projectPath = path.join(root, 'Web.csproj');
        fs.mkdirSync(path.join(root, 'obj'));
        // Web -> Core -> Data -> Core (a cycle), Core brings Riok.Mapperly, Data brings Dapper
        fs.writeFileSync(path.join(root, 'obj', 'project.assets.json'), JSON.stringify({
            targets: {
                'net10.0': {
                    'Core/1.0.0': { type: 'project', dependencies: { 'Riok.Mapperly': '4.3.1', Data: '1.0.0' } },
                    'Data/1.0.0': { type: 'project', dependencies: { Dapper: '2.1.35', Core: '1.0.0' } },
                    'Riok.Mapperly/4.3.1': { type: 'package' },
                    'Dapper/2.1.35': { type: 'package' },
                    'Lonely/1.0.0': { type: 'project' },
                },
            },
            project: { frameworks: { 'net10.0': { dependencies: {} } } },
        }));
        env.directChildren = projectIds(['Core', 'Lonely']);
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    const projects = () => NodeIdService.parse(NodeIdService.generateDependencyCategoryId(env.projectPath, 'projects'));
    const summary = (children: { type: string; name: string; hasChildren?: boolean }[] | undefined) =>
        (children ?? []).map(child => `${child.type}:${child.name}${child.hasChildren ? ' >' : ''}`);

    it('marks a project reference with dependencies as expandable, one without as not', () => {
        expect(summary(packageChildren(projects()))).toEqual(['dependency:Core >', 'dependency:Lonely']);
    });

    it('expands a project reference into its packages and projects', () => {
        const core = packageChildren(projects())!.find(child => child.name === 'Core')!;
        expect(summary(packageChildren(NodeIdService.parse(core.nodeId)))).toEqual(['transitivePackage:Riok.Mapperly (4.3.1)', 'transitiveProject:Data >']);
    });

    it('expands further, and stops at a project already up the chain (a cycle)', () => {
        const core = packageChildren(projects())!.find(child => child.name === 'Core')!;
        const data = packageChildren(NodeIdService.parse(core.nodeId))!.find(child => child.name === 'Data')!;
        expect(summary(packageChildren(NodeIdService.parse(data.nodeId)))).toEqual(['transitivePackage:Dapper (2.1.35)']);
    });
});

