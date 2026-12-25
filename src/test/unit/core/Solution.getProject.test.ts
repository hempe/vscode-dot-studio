// Solution.getProject finds the project a folder or file belongs to by its path
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', () => {
    const disposable = { dispose: () => { } };
    class EventEmitter<T> {
        private listeners: Array<(value: T) => void> = [];
        event = (listener: (value: T) => void) => { this.listeners.push(listener); return disposable; };
        fire(value?: T) { this.listeners.forEach(listener => listener(value as T)); }
        dispose() { this.listeners = []; }
    }
    return {
        EventEmitter,
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (p: string) => ({ fsPath: p }) },
        workspace: {
            createFileSystemWatcher: () => ({ onDidChange: () => disposable, onDidCreate: () => disposable, onDidDelete: () => disposable, dispose: () => { } }),
            workspaceFolders: undefined,
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
        },
        window: { showWarningMessage: async () => undefined },
        commands: { executeCommand: async () => undefined },
    };
});

vi.mock('../../../core/constants', async () => ({
    ...(await vi.importActual<typeof import('../../../core/constants')>('../../../core/constants')),
    isSystemPath: () => false
}));

import { Solution } from '../../../core/Solution';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';

beforeEach(() => { vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined); });
afterEach(() => { vi.restoreAllMocks(); });

describe('Solution.getProject', () => {
    let dir: string;
    let solution: Solution;

    const project = (relative: string) => {
        const file = path.join(dir, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, '<Project Sdk="Microsoft.NET.Sdk"></Project>');
    };

    beforeEach(async () => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-getproject-')));
        // `dotnet sln add` writes the project that was added first first: Foo before Foo.Tests, and Outer before Outer/Inner
        project('Acme.Packager/Acme.Packager.csproj');
        project('Acme.Packager.Tests/Acme.Packager.Tests.csproj');
        project('Outer/Outer.csproj');
        project('Outer/Inner/Inner.csproj');
        fs.mkdirSync(path.join(dir, 'Acme.Packager.Tests', 'Sub'), { recursive: true });
        fs.mkdirSync(path.join(dir, 'Acme.Packager', 'Sub'), { recursive: true });
        fs.mkdirSync(path.join(dir, 'Outer', 'Inner', 'Deep'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'App.slnx'), `<Solution>
  <Project Path="Acme.Packager/Acme.Packager.csproj" />
  <Project Path="Acme.Packager.Tests/Acme.Packager.Tests.csproj" />
  <Project Path="Outer/Outer.csproj" />
  <Project Path="Outer/Inner/Inner.csproj" />
</Solution>
`);
        solution = new Solution(path.join(dir, 'App.slnx'));
        await solution.ready;
    });

    afterEach(() => {
        solution.dispose();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    const nameOf = (folder: string) => solution.getProject(path.join(dir, folder))?.name;

    it('finds a project by its project file', () => {
        expect(nameOf('Acme.Packager.Tests/Acme.Packager.Tests.csproj')).toBe('Acme.Packager.Tests');
    });

    it('finds the project of a folder inside it', () => {
        expect(nameOf('Acme.Packager/Sub')).toBe('Acme.Packager');
    });

    it('does not take a project whose folder name is only the start of another project folder name', () => {
        // The folder of Acme.Packager.Tests starts with the folder of Acme.Packager: the folders of the tests expanded empty
        expect(nameOf('Acme.Packager.Tests/Sub')).toBe('Acme.Packager.Tests');
        expect(nameOf('Acme.Packager.Tests')).toBe('Acme.Packager.Tests');
    });

    it('takes the innermost project of a nested folder structure', () => {
        expect(nameOf('Outer/Inner/Deep')).toBe('Inner');
        expect(nameOf('Outer/Other')).toBe('Outer');
    });

    it('finds nothing for a path outside every project', () => {
        expect(nameOf('Elsewhere/Sub')).toBeUndefined();
    });
});

describe('Solution: the solution file changes outside the extension (review A1-02)', () => {
    let dir: string;
    let solution: Solution;
    const write = (projects: string[]) => fs.writeFileSync(path.join(dir, 'App.slnx'),
        `<Solution>\n${projects.map(project => `  <Project Path="${project}" />`).join('\n')}\n</Solution>\n`);
    const project = (relative: string) => {
        fs.mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true });
        fs.writeFileSync(path.join(dir, relative), '<Project Sdk="Microsoft.NET.Sdk"></Project>');
    };
    const changed = () => (solution as unknown as { handleSolutionFileChanged(): Promise<void> }).handleSolutionFileChanged();

    beforeEach(async () => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-external-')));
        project('Foo/Foo.csproj');
        project('Bar/Bar.csproj');
        write(['Foo/Foo.csproj']);
        solution = new Solution(path.join(dir, 'App.slnx'));
        await solution.ready;
    });
    afterEach(() => { solution.dispose(); fs.rmSync(dir, { recursive: true, force: true }); });

    it('a project added outside gets its own Project and the others are kept', async () => {
        const foo = solution.getProject(path.join(dir, 'Foo', 'Foo.csproj'));
        write(['Foo/Foo.csproj', 'Bar/Bar.csproj']);
        await changed();
        expect([...solution.projects.keys()].sort()).toEqual([path.join(dir, 'Bar', 'Bar.csproj'), path.join(dir, 'Foo', 'Foo.csproj')]);
        expect(solution.getProject(path.join(dir, 'Foo', 'Foo.csproj'))).toBe(foo);
        expect(solution.getProject(path.join(dir, 'Bar', 'Bar.csproj'))?.name).toBe('Bar');
    });

    it('a project removed outside is dropped from the model', async () => {
        write(['Foo/Foo.csproj', 'Bar/Bar.csproj']);
        await changed();
        write(['Bar/Bar.csproj']);
        await changed();
        expect([...solution.projects.keys()]).toEqual([path.join(dir, 'Bar', 'Bar.csproj')]);
    });
});
