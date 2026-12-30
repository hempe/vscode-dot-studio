// The file actions of the Solution Explorer (open, delete, reveal, Add Existing Item, new file/folder, copy/cut/paste,
// Exclude From Project / Include In Project, Remove Link) against real files in a temp folder
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const ui = {
    /** The answers of the next warning questions, in order */
    answers: [] as (string | undefined)[],
    warnings: [] as string[],
    errors: [] as string[],
    shown: [] as string[],
    commands: [] as unknown[][],
    trashed: [] as { path: string; options: any }[],
    openDialog: undefined as string[] | undefined,
    quickPick: undefined as string | undefined,
    quickPickItems: [] as string[],
    /** No trash where the files are (WSL, Remote-SSH, a container): moving to the trash fails as in VS Code */
    noTrash: false,
};

vi.mock('vscode', () => {
    const nodeFs = require('fs');
    const fsStat = (p: string) => nodeFs.statSync(p);
    return {
        Uri: { file: (p: string) => ({ fsPath: p }) },
        FileType: { File: 1, Directory: 2 },
        EventEmitter: class { event = () => ({ dispose: () => { } }); fire() { } dispose() { } },
        workspace: {
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
            fs: {
                stat: async (uri: any) => ({ type: fsStat(uri.fsPath).isDirectory() ? 2 : 1 }),
                rename: async (from: any, to: any) => nodeFs.renameSync(from.fsPath, to.fsPath),
                copy: async (from: any, to: any) => nodeFs.cpSync(from.fsPath, to.fsPath, { recursive: true }),
                delete: async (uri: any, options: any) => {
                    if (ui.noTrash && options?.useTrash) {
                        // VS Code's file service where the provider has no trash (its message, an Error and not a FileSystemError code)
                        throw new Error(`Unable to delete file '${uri.fsPath}' via trash because provider does not support it.`);
                    }
                    ui.trashed.push({ path: uri.fsPath, options });
                    nodeFs.rmSync(uri.fsPath, { recursive: true, force: true });
                },
            },
        },
        window: {
            showWarningMessage: async (message: string) => { ui.warnings.push(message); return ui.answers.shift(); },
            showErrorMessage: async (message: string) => { ui.errors.push(message); },
            showInformationMessage: async () => undefined,
            showTextDocument: async (uri: any) => {
                if (!nodeFs.existsSync(uri.fsPath)) { throw new Error(`cannot open ${uri.fsPath}`); }
                ui.shown.push(uri.fsPath);
            },
            showOpenDialog: async () => ui.openDialog?.map(p => ({ fsPath: p })),
            showQuickPick: async (items: { label: string }[]) => {
                ui.quickPickItems = items.map(item => item.label);
                return items.find(item => item.label === ui.quickPick);
            },
        },
        commands: { executeCommand: async (...args: unknown[]) => { ui.commands.push(args); } },
    };
});

/** The projects of the active solution: real project files, MSBuild's evaluation is given per test */
const solution = { projects: new Map<string, any>(), forceRefreshAllProjects: vi.fn(async () => { }) };
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => solution } }));

import {
    clipboard, createFile, createFolder, handleAddExistingItem, handleAddExistingItemAsLink, handleCopy, handleCut, handleDeleteFile, handleItemMembership,
    handleOpenFile, handlePaste, handleRemoveLink, handleRemoveMissingItem, handleRevealInExplorer, projectsLinking,
} from '../../../../services/solution/actions/fileActions';
import { NodeId } from '../../../../services/solution/nodeIdService';
import { ProjectItemsService } from '../../../../services/project/items/projectItemsService';
import { ProjectItems } from '../../../../services/project/items/projectItems';

const projectXml = (items = '') => `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>
${items}</Project>
`;

let dir: string;
const at = (...parts: string[]) => path.join(dir, ...parts);
const file = (p: string, project?: string): NodeId => ({ type: 'file', path: p, project });
const folder = (p: string): NodeId => ({ type: 'folder', path: p });

/** Adds a project to the solution; `items` is what MSBuild evaluates it to (per project, for ProjectItemsService) */
function addProject(projectPath: string, content: string) {
    fs.mkdirSync(path.dirname(projectPath), { recursive: true });
    fs.writeFileSync(projectPath, content);
    const project = { name: path.basename(projectPath, '.csproj'), projectPath, reevaluateItems: vi.fn(async () => { }) };
    solution.projects.set(projectPath, project);
    return project;
}

const entry = (fullPath: string, itemType: string, linked = false, virtualPath = fullPath) => ({ fullPath, virtualPath, itemType, linked });

beforeEach(() => {
    // The handlers log their failures; the tests check what the user is shown
    vi.spyOn(console, 'error').mockImplementation(() => { });
    Object.assign(ui, { answers: [], warnings: [], errors: [], shown: [], commands: [], trashed: [], openDialog: undefined, quickPick: undefined, quickPickItems: [], noTrash: false });
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'file-actions-')));
    solution.projects.clear();
    solution.forceRefreshAllProjects.mockClear();
    clipboard.current = null;
});
afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
});

describe('Open', () => {
    it('opens the file in an editor', async () => {
        fs.writeFileSync(at('Program.cs'), '');
        await handleOpenFile(file(at('Program.cs')));
        expect(ui.shown).toEqual([at('Program.cs')]);
        expect(ui.commands).toEqual([]);
    });

    it('opens a generated file read-only, as the next build overwrites it', async () => {
        fs.writeFileSync(at('Gen.g.cs'), '');
        await handleOpenFile({ type: 'generatedFile', path: at('Gen.g.cs') });
        expect(ui.shown).toEqual([at('Gen.g.cs')]);
        expect(ui.commands).toEqual([['workbench.action.files.setActiveEditorReadonlyInSession']]);
    });

    it('opens a .resx with the editor VS Code associates with it (the resource editor)', async () => {
        fs.writeFileSync(at('Strings.resx'), '');
        await handleOpenFile(file(at('Strings.resx')));
        expect(ui.shown).toEqual([]);
        expect(ui.commands.map(([command, uri]) => [command, (uri as { fsPath: string }).fsPath])).toEqual([['vscode.open', at('Strings.resx')]]);
    });

    it('shows an error when the file cannot be opened', async () => {
        await handleOpenFile(file(at('Missing.cs')));
        expect(ui.errors).toHaveLength(1);
        expect(ui.errors[0]).toMatch(/^Error opening file:/);
    });

    it('shows an error when the node has no path', async () => {
        await handleOpenFile(file(''));
        expect(ui.errors).toEqual(['Error: Cannot determine file path to open']);
    });
});

describe('Delete', () => {
    it('asks first and moves the file to the trash', async () => {
        fs.writeFileSync(at('Program.cs'), '');
        ui.answers = ['Delete'];
        await handleDeleteFile(file(at('Program.cs')));
        expect(ui.warnings).toEqual(["Delete the file 'Program.cs'? It is moved to the trash."]);
        expect(ui.trashed).toEqual([{ path: at('Program.cs'), options: { recursive: false, useTrash: true } }]);
        expect(fs.existsSync(at('Program.cs'))).toBe(false);
    });

    it('moves a folder to the trash with everything in it', async () => {
        fs.mkdirSync(at('Models'));
        fs.writeFileSync(at('Models', 'Order.cs'), '');
        ui.answers = ['Delete'];
        await handleDeleteFile(folder(at('Models')));
        expect(ui.warnings).toEqual(["Delete the folder 'Models'? Everything in it is moved to the trash."]);
        expect(ui.trashed).toEqual([{ path: at('Models'), options: { recursive: true, useTrash: true } }]);
    });

    it('leaves the file when the question is cancelled', async () => {
        fs.writeFileSync(at('Program.cs'), '');
        await handleDeleteFile(file(at('Program.cs')));
        expect(ui.trashed).toEqual([]);
        expect(fs.existsSync(at('Program.cs'))).toBe(true);
    });

    it('shows an error for a file that no longer exists', async () => {
        await handleDeleteFile(file(at('Gone.cs')));
        expect(ui.warnings).toEqual([]);
        expect(ui.errors[0]).toMatch(/^Error deleting:/);
    });

    describe('where there is no trash (WSL, Remote-SSH, a container)', () => {
        it('asks to delete permanently, as VS Code\'s Explorer does, and deletes it then', async () => {
            fs.writeFileSync(at('Program.cs'), '');
            ui.noTrash = true;
            ui.answers = ['Delete', 'Delete Permanently'];
            await handleDeleteFile(file(at('Program.cs')));
            expect(ui.warnings).toEqual(["Delete the file 'Program.cs'? It is moved to the trash.", "'Program.cs' cannot be moved to the trash. Delete it permanently?"]);
            expect(ui.trashed).toEqual([{ path: at('Program.cs'), options: { recursive: false, useTrash: false } }]);
            expect(fs.existsSync(at('Program.cs'))).toBe(false);
            expect(ui.errors).toEqual([]);
        });

        it('keeps the file when the second question is cancelled, without an error', async () => {
            fs.mkdirSync(at('Models'));
            ui.noTrash = true;
            ui.answers = ['Delete', undefined];
            await handleDeleteFile(folder(at('Models')));
            expect(ui.warnings[1]).toBe("'Models' cannot be moved to the trash. Delete it permanently?");
            expect(fs.existsSync(at('Models'))).toBe(true);
            expect(ui.errors).toEqual([]);
        });
    });

    describe('a linked file', () => {
        let shared: string;
        let projectPath: string;
        beforeEach(() => {
            shared = at('Shared', 'Common.cs');
            fs.mkdirSync(path.dirname(shared));
            fs.writeFileSync(shared, '');
            projectPath = at('App', 'App.csproj');
            addProject(projectPath, projectXml('  <ItemGroup>\n    <Compile Include="..\\Shared\\Common.cs" Link="Common.cs" />\n  </ItemGroup>\n'));
            const items = new ProjectItems(path.dirname(projectPath), [entry(shared, 'Compile', true, at('App', 'Common.cs'))]);
            vi.spyOn(ProjectItemsService.instance, 'get').mockImplementation(p => p === projectPath ? items : undefined);
        });

        it('is known as linked by the project that links it', () => {
            expect(projectsLinking(shared).map(project => project.name)).toEqual(['App']);
        });

        it('warns that Delete deletes the real file, and Delete trashes it', async () => {
            ui.answers = ['Delete'];
            await handleDeleteFile(file(shared));
            expect(ui.warnings).toEqual(["Delete the linked file 'Common.cs'?"]);
            expect(ui.trashed).toEqual([{ path: shared, options: { recursive: false, useTrash: true } }]);
        });

        it('offers Remove Link, which takes the item out of the project file and keeps the file', async () => {
            ui.answers = ['Remove Link'];
            await handleDeleteFile(file(shared));
            expect(ui.trashed).toEqual([]);
            expect(fs.existsSync(shared)).toBe(true);
            expect(fs.readFileSync(projectPath, 'utf8')).not.toContain('Common.cs');
            expect(solution.projects.get(projectPath).reevaluateItems).toHaveBeenCalled();
        });

        it('changes nothing when the question is cancelled', async () => {
            await handleDeleteFile(file(shared));
            expect(ui.trashed).toEqual([]);
            expect(fs.readFileSync(projectPath, 'utf8')).toContain('Common.cs');
        });
    });
});

describe('Remove from Project on a missing file (Visual Studio: the item with a warning)', () => {
    it('takes the item of the missing file out of the project file, and the project evaluates again', async () => {
        const projectPath = at('App', 'App.csproj');
        const project = addProject(projectPath, projectXml('  <ItemGroup>\n    <Compile Include="Deleted.cs" />\n    <None Include="Keep.txt" />\n  </ItemGroup>\n'));
        const missing = at('App', 'Deleted.cs');
        vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(new ProjectItems(path.dirname(projectPath), [entry(missing, 'Compile')]));
        await handleRemoveMissingItem(file(missing, projectPath));
        const xml = fs.readFileSync(projectPath, 'utf8');
        expect(xml).not.toContain('Deleted.cs');
        expect(xml).toContain('<None Include="Keep.txt" />');
        expect(project.reevaluateItems).toHaveBeenCalled();
    });

    it('says where to look when no item of its own lists it (a wildcard, Directory.Build.props)', async () => {
        const projectPath = at('App', 'App.csproj');
        addProject(projectPath, projectXml('  <ItemGroup>\n    <Compile Include="Gen\\*.cs" />\n  </ItemGroup>\n'));
        const missing = at('App', 'Gen', 'Deleted.cs');
        vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(new ProjectItems(path.dirname(projectPath), [entry(missing, 'Compile')]));
        await handleRemoveMissingItem(file(missing, projectPath));
        expect(ui.warnings).toEqual(['Deleted.cs is not an item of its own in App.csproj: a wildcard or another file (Directory.Build.props, an import) adds it. Remove it there.']);
    });
});

describe('Remove Link', () => {
    let shared: string;
    beforeEach(() => {
        shared = at('Shared', 'Common.cs');
        fs.mkdirSync(path.dirname(shared));
        fs.writeFileSync(shared, '');
    });

    const linkIn = (name: string, items = '  <ItemGroup>\n    <Compile Include="..\\Shared\\Common.cs" Link="Common.cs" />\n  </ItemGroup>\n') => {
        const projectPath = at(name, `${name}.csproj`);
        addProject(projectPath, projectXml(items));
        return projectPath;
    };
    const evaluatedAsLinked = (...projectPaths: string[]) => {
        const evaluated = new Map(projectPaths.map(p => [p, new ProjectItems(path.dirname(p), [entry(shared, 'Compile', true, path.join(path.dirname(p), 'Common.cs'))])]));
        vi.spyOn(ProjectItemsService.instance, 'get').mockImplementation(p => evaluated.get(p));
    };

    it('says so when the file is not linked by any project', async () => {
        await handleRemoveLink(file(shared));
        expect(ui.warnings).toEqual(['Common.cs is not a linked file of a project.']);
    });

    it('asks which project when several link the file, and removes only that link', async () => {
        const app = linkIn('App');
        const web = linkIn('Web');
        evaluatedAsLinked(app, web);
        ui.quickPick = 'Web';
        await handleRemoveLink(file(shared));
        expect(ui.quickPickItems).toEqual(['App', 'Web']);
        expect(fs.readFileSync(app, 'utf8')).toContain('Common.cs');
        expect(fs.readFileSync(web, 'utf8')).not.toContain('Common.cs');
    });

    it('changes nothing when the project question is cancelled', async () => {
        const app = linkIn('App');
        const web = linkIn('Web');
        evaluatedAsLinked(app, web);
        await handleRemoveLink(file(shared));
        expect(fs.readFileSync(app, 'utf8')).toContain('Common.cs');
        expect(fs.readFileSync(web, 'utf8')).toContain('Common.cs');
    });

    it('takes the project whose tree shows the file without asking', async () => {
        const app = linkIn('App');
        const web = linkIn('Web');
        evaluatedAsLinked(app, web);
        await handleRemoveLink(file(shared, app));
        expect(ui.quickPickItems).toEqual([]);
        expect(fs.readFileSync(app, 'utf8')).not.toContain('Common.cs');
        expect(fs.readFileSync(web, 'utf8')).toContain('Common.cs');
    });

    it('warns when a wildcard adds the link, as there is no item of its own to remove', async () => {
        const app = linkIn('App', '  <ItemGroup>\n    <Compile Include="..\\Shared\\*.cs" LinkBase="Shared" />\n  </ItemGroup>\n');
        evaluatedAsLinked(app);
        const before = fs.readFileSync(app, 'utf8');
        await handleRemoveLink(file(shared));
        expect(ui.warnings[0]).toMatch(/^The link to Common.cs is not an item of its own in App.csproj/);
        expect(fs.readFileSync(app, 'utf8')).toBe(before);
    });

    it('shows an error when the project file cannot be read', async () => {
        const app = linkIn('App');
        evaluatedAsLinked(app);
        fs.rmSync(app);
        await handleRemoveLink(file(shared));
        expect(ui.errors[0]).toMatch(/^Could not remove the link to Common.cs:/);
    });
});

describe('Reveal in File Explorer', () => {
    it('reveals the item in the operating system', async () => {
        await handleRevealInExplorer(file(at('Program.cs')));
        expect(ui.commands).toEqual([['revealFileInOS', { fsPath: at('Program.cs') }]]);
    });

    it('shows an error when the node has no path', async () => {
        await handleRevealInExplorer(file(''));
        expect(ui.errors).toEqual(['Error: Cannot determine path to reveal in explorer']);
    });
});

describe('Add Existing Item', () => {
    let outside: string;
    beforeEach(() => {
        outside = at('outside');
        fs.mkdirSync(outside);
        fs.writeFileSync(path.join(outside, 'Helper.cs'), 'new');
        fs.writeFileSync(path.join(outside, 'Notes.txt'), 'notes');
    });

    it('copies the picked files into the project folder', async () => {
        const projectPath = at('App', 'App.csproj');
        addProject(projectPath, projectXml());
        ui.openDialog = [path.join(outside, 'Helper.cs'), path.join(outside, 'Notes.txt')];
        await handleAddExistingItem({ type: 'project', path: projectPath });
        expect(fs.readFileSync(at('App', 'Helper.cs'), 'utf8')).toBe('new');
        expect(fs.readFileSync(at('App', 'Notes.txt'), 'utf8')).toBe('notes');
        expect(fs.existsSync(path.join(outside, 'Helper.cs'))).toBe(true);
    });

    it('copies into the folder it was chosen on', async () => {
        fs.mkdirSync(at('App', 'Models'), { recursive: true });
        ui.openDialog = [path.join(outside, 'Helper.cs')];
        await handleAddExistingItem(folder(at('App', 'Models')));
        expect(fs.existsSync(at('App', 'Models', 'Helper.cs'))).toBe(true);
    });

    it('asks before replacing a file of the same name and keeps it when not confirmed', async () => {
        fs.mkdirSync(at('App'));
        fs.writeFileSync(at('App', 'Helper.cs'), 'old');
        ui.openDialog = [path.join(outside, 'Helper.cs')];
        await handleAddExistingItem(folder(at('App')));
        expect(ui.warnings).toEqual(["A file with the name 'Helper.cs' already exists. Do you want to replace it?"]);
        expect(fs.readFileSync(at('App', 'Helper.cs'), 'utf8')).toBe('old');
    });

    it('replaces the file when confirmed', async () => {
        fs.mkdirSync(at('App'));
        fs.writeFileSync(at('App', 'Helper.cs'), 'old');
        ui.openDialog = [path.join(outside, 'Helper.cs')];
        ui.answers = ['Replace'];
        await handleAddExistingItem(folder(at('App')));
        expect(fs.readFileSync(at('App', 'Helper.cs'), 'utf8')).toBe('new');
    });

    it('does nothing when the dialog is cancelled', async () => {
        fs.mkdirSync(at('App'));
        await handleAddExistingItem(folder(at('App')));
        expect(fs.readdirSync(at('App'))).toEqual([]);
    });

    it('shows an error when a picked file cannot be copied', async () => {
        fs.mkdirSync(at('App'));
        ui.openDialog = [path.join(outside, 'Gone.cs')];
        await handleAddExistingItem(folder(at('App')));
        expect(ui.errors[0]).toMatch(/^Error adding existing items:/);
    });
});

describe('Add Existing Item As Link', () => {
    let shared: string;
    beforeEach(() => {
        shared = at('Shared');
        fs.mkdirSync(shared);
        fs.writeFileSync(path.join(shared, 'Version.cs'), 'shared');
    });

    it('links a file outside the project into the folder it was chosen on, without copying it', async () => {
        const projectPath = at('App', 'App.csproj');
        const project = addProject(projectPath, projectXml());
        fs.mkdirSync(at('App', 'Models'));
        ui.openDialog = [path.join(shared, 'Version.cs')];
        await handleAddExistingItemAsLink({ type: 'folder', path: at('App', 'Models'), project: projectPath });
        expect(fs.readFileSync(projectPath, 'utf8')).toContain('<Compile Include="..\\Shared\\Version.cs" Link="Models\\Version.cs" />');
        expect(fs.existsSync(at('App', 'Models', 'Version.cs'))).toBe(false);
        expect(project.reevaluateItems).toHaveBeenCalled();
    });

    it('on the project node links at the project root', async () => {
        const projectPath = at('App', 'App.csproj');
        addProject(projectPath, projectXml());
        ui.openDialog = [path.join(shared, 'Version.cs')];
        await handleAddExistingItemAsLink({ type: 'project', path: projectPath });
        expect(fs.readFileSync(projectPath, 'utf8')).toContain('Link="Version.cs"');
    });

    it('a file inside the project folder is not linked (the project has it already), and says so', async () => {
        const projectPath = at('App', 'App.csproj');
        addProject(projectPath, projectXml());
        fs.writeFileSync(at('App', 'Local.cs'), '');
        ui.openDialog = [at('App', 'Local.cs')];
        await handleAddExistingItemAsLink({ type: 'project', path: projectPath });
        expect(fs.readFileSync(projectPath, 'utf8')).toBe(projectXml());
        expect(ui.warnings).toEqual(['Local.cs is inside the project folder already; only files outside it are added as links.']);
    });

    it('does nothing when the dialog is cancelled', async () => {
        const projectPath = at('App', 'App.csproj');
        addProject(projectPath, projectXml());
        await handleAddExistingItemAsLink({ type: 'project', path: projectPath });
        expect(fs.readFileSync(projectPath, 'utf8')).toBe(projectXml());
    });
});

describe('New File and New Folder', () => {
    it('creates an empty file, with the folders on the way', async () => {
        await createFile(at('Models', 'Order.cs'));
        expect(fs.readFileSync(at('Models', 'Order.cs'), 'utf8')).toBe('');
    });

    it('never empties an existing file', async () => {
        fs.writeFileSync(at('Order.cs'), 'class Order { }');
        await expect(createFile(at('Order.cs'))).rejects.toThrow('Order.cs already exists');
        expect(fs.readFileSync(at('Order.cs'), 'utf8')).toBe('class Order { }');
    });

    it('creates a folder', async () => {
        await createFolder(at('Models'));
        expect(fs.statSync(at('Models')).isDirectory()).toBe(true);
    });

    it('refuses a folder that already exists', async () => {
        fs.mkdirSync(at('Models'));
        await expect(createFolder(at('Models'))).rejects.toThrow('Models already exists');
    });
});

describe('Copy, Cut and Paste', () => {
    beforeEach(() => {
        fs.mkdirSync(at('A'));
        fs.mkdirSync(at('B'));
        fs.writeFileSync(at('A', 'readme.txt'), 'hello');
    });

    it('Paste with nothing copied says so', async () => {
        await handlePaste(folder(at('B')));
        expect(ui.warnings).toEqual(['Nothing to paste']);
    });

    it('Copy then Paste into another folder copies the file and keeps the clipboard', async () => {
        await handleCopy(file(at('A', 'readme.txt')));
        await handlePaste(folder(at('B')));
        expect(fs.readFileSync(at('B', 'readme.txt'), 'utf8')).toBe('hello');
        expect(fs.existsSync(at('A', 'readme.txt'))).toBe(true);
        expect(solution.forceRefreshAllProjects).toHaveBeenCalled();
        // Pasting again in yet another place still works
        fs.mkdirSync(at('C'));
        await handlePaste(folder(at('C')));
        expect(fs.existsSync(at('C', 'readme.txt'))).toBe(true);
    });

    it('Cut then Paste moves the file and empties the clipboard', async () => {
        await handleCut(file(at('A', 'readme.txt')));
        await handlePaste(folder(at('B')));
        expect(fs.existsSync(at('A', 'readme.txt'))).toBe(false);
        expect(fs.readFileSync(at('B', 'readme.txt'), 'utf8')).toBe('hello');
        expect(clipboard.current).toBeNull();
    });

    it('Paste on a file pastes into the folder of that file', async () => {
        fs.writeFileSync(at('B', 'Other.cs'), '');
        await handleCopy(file(at('A', 'readme.txt')));
        await handlePaste(file(at('B', 'Other.cs')));
        expect(fs.existsSync(at('B', 'readme.txt'))).toBe(true);
    });

    it('Paste onto a place that does not exist shows an error', async () => {
        await handleCopy(file(at('A', 'readme.txt')));
        await handlePaste(folder(at('Gone')));
        expect(ui.errors).toEqual(['Target path does not exist']);
    });

    it('Paste of an item deleted since it was copied shows an error', async () => {
        await handleCopy(file(at('A', 'readme.txt')));
        fs.rmSync(at('A', 'readme.txt'));
        await handlePaste(folder(at('B')));
        expect(ui.errors).toEqual(['Source item no longer exists']);
        expect(fs.readdirSync(at('B'))).toEqual([]);
    });

    it('Paste over a file of the same name replaces it only when confirmed', async () => {
        fs.writeFileSync(at('B', 'readme.txt'), 'old');
        await handleCopy(file(at('A', 'readme.txt')));
        await handlePaste(folder(at('B')));
        expect(fs.readFileSync(at('B', 'readme.txt'), 'utf8')).toBe('old');

        ui.answers = ['Replace'];
        await handlePaste(folder(at('B')));
        expect(fs.readFileSync(at('B', 'readme.txt'), 'utf8')).toBe('hello');
    });

    it('Copy and Cut of a node without a path show an error', async () => {
        await handleCopy(file(''));
        await handleCut(file(''));
        expect(ui.errors).toEqual(['Error: Cannot determine item path', 'Error: Cannot determine item path']);
        expect(clipboard.current).toBeNull();
    });
});

describe('Exclude From Project and Include In Project', () => {
    let projectPath: string;
    let target: string;
    beforeEach(() => {
        projectPath = at('App', 'App.csproj');
        target = at('App', 'Old.cs');
    });

    /** MSBuild's evaluation before and after the edit */
    const evaluations = (...results: (ProjectItems | undefined)[]) => {
        const spy = vi.spyOn(ProjectItemsService.instance, 'evaluate');
        for (const result of results) { spy.mockResolvedValueOnce(result); }
        return spy;
    };

    it('Exclude adds a Remove item for the file and evaluates the project again', async () => {
        const project = addProject(projectPath, projectXml('  <ItemGroup>\n    <None Include="x.txt" />\n  </ItemGroup>\n'));
        fs.writeFileSync(target, '');
        evaluations(new ProjectItems(path.dirname(projectPath), [entry(target, 'Compile')]), new ProjectItems(path.dirname(projectPath), []));
        await handleItemMembership(file(target), true);
        expect(fs.readFileSync(projectPath, 'utf8')).toContain('<Compile Remove="Old.cs" />');
        expect(project.reevaluateItems).toHaveBeenCalled();
        expect(ui.warnings).toEqual([]);
    });

    it('Exclude writes the project file once another process lets go of it (Windows: EBUSY while MSBuild reads it)', async () => {
        // Windows run 51969586898 (2.16): Exclude 3.5 s after Include failed with EBUSY, the C# server's reload was reading Shop.Core.csproj
        addProject(projectPath, projectXml());
        fs.writeFileSync(target, '');
        evaluations(new ProjectItems(path.dirname(projectPath), [entry(target, 'Compile')]), new ProjectItems(path.dirname(projectPath), []));
        const write = fs.promises.writeFile.bind(fs.promises);
        let busy = 2;
        vi.spyOn(fs.promises, 'writeFile').mockImplementation(async (...args: Parameters<typeof fs.promises.writeFile>) => {
            if (args[0] === projectPath && busy-- > 0) {
                throw Object.assign(new Error(`EBUSY: resource busy or locked, open '${projectPath}'`), { code: 'EBUSY' });
            }
            return write(...args);
        });
        await handleItemMembership(file(target), true);
        expect(ui.errors).toEqual([]);
        expect(fs.readFileSync(projectPath, 'utf8')).toContain('<Compile Remove="Old.cs" />');
    });

    it('Include deletes the Remove item that excluded the file', async () => {
        addProject(projectPath, projectXml('  <ItemGroup>\n    <Compile Remove="Old.cs" />\n  </ItemGroup>\n'));
        fs.writeFileSync(target, '');
        evaluations(new ProjectItems(path.dirname(projectPath), []), new ProjectItems(path.dirname(projectPath), [entry(target, 'Compile')]));
        await handleItemMembership(file(target), false);
        expect(fs.readFileSync(projectPath, 'utf8')).not.toContain('Old.cs');
        expect(ui.warnings).toEqual([]);
    });

    it('warns when the file is still in the project after Exclude', async () => {
        addProject(projectPath, projectXml());
        fs.writeFileSync(target, '');
        const items = new ProjectItems(path.dirname(projectPath), [entry(target, 'Compile')]);
        evaluations(items, items);
        await handleItemMembership(file(target), true);
        expect(ui.warnings[0]).toMatch(/^Old.cs is still in the project/);
    });

    it('Exclude without the .NET SDK says the project items could not be read', async () => {
        addProject(projectPath, projectXml());
        const before = fs.readFileSync(projectPath, 'utf8');
        evaluations(undefined);
        await handleItemMembership(file(target), true);
        expect(ui.errors).toEqual(['Could not read the project items (is the .NET SDK installed?).']);
        expect(fs.readFileSync(projectPath, 'utf8')).toBe(before);
    });

    it('refuses to exclude a folder that is a project of its own', async () => {
        addProject(projectPath, projectXml());
        await handleItemMembership(folder(at('App')), true);
        expect(ui.warnings).toEqual(['This folder is a project of its own; use Remove or Delete on the project.']);
    });

    it('says so for an item outside every project', async () => {
        await handleItemMembership(file(at('loose.cs')), true);
        expect(ui.warnings).toEqual(['The item is not in a project.']);
    });

    it('asks before including a folder of more than 200 files, and adds nothing when cancelled', async () => {
        addProject(projectPath, projectXml());
        fs.mkdirSync(at('App', 'bulk'));
        for (let i = 0; i < 201; i++) { fs.writeFileSync(at('App', 'bulk', `f${i}.txt`), ''); }
        const before = fs.readFileSync(projectPath, 'utf8');
        evaluations(new ProjectItems(path.dirname(projectPath), []));
        await handleItemMembership(folder(at('App', 'bulk')), false);
        expect(ui.warnings).toEqual(['Include 201 files?']);
        expect(fs.readFileSync(projectPath, 'utf8')).toBe(before);
    });

    it('shows an error when the project file cannot be read', async () => {
        addProject(projectPath, projectXml());
        fs.rmSync(projectPath);
        evaluations(new ProjectItems(path.dirname(projectPath), [entry(target, 'Compile')]));
        await handleItemMembership(file(target), true);
        expect(ui.errors[0]).toMatch(/^Could not exclude Old.cs:/);
    });
});
