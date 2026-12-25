// Add New Item on the solution and on solution folders (Visual Studio's; vscode-solution-explorer issue #226):
// the file goes next to the solution and into the solution folder clicked, or "Solution Items" for the solution
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { withDotnet } from '../../testSupport/dotnet';

const ui = {
    replace: false,
    questions: [] as string[],
    opened: [] as string[],
    errors: [] as string[],
};

vi.mock('vscode', () => {
    const disposable = { dispose: () => { } };
    const watcher = { onDidChange: () => disposable, onDidCreate: () => disposable, onDidDelete: () => disposable, dispose: () => { } };
    class EventEmitter { event = () => disposable; fire() { } dispose() { } }
    return {
        env: { language: 'en' },
        EventEmitter,
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (p: string) => ({ fsPath: p }) },
        workspace: {
            createFileSystemWatcher: () => watcher,
            workspaceFolders: undefined,
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
        },
        window: {
            createOutputChannel: () => ({ appendLine: () => { }, show: () => { } }),
            showWarningMessage: async (message: string, _options: unknown, button: string) => { ui.questions.push(message); return ui.replace ? button : undefined; },
            showInformationMessage: async () => undefined,
            showErrorMessage: async (message: string) => { ui.errors.push(message); },
            showTextDocument: async (uri: { fsPath: string }) => { ui.opened.push(uri.fsPath); },
        },
        commands: { executeCommand: async () => undefined },
    };
});

// Its own template cache: another file's dotnet new rewrites the shared one while this one reads it (#29)
vi.mock('child_process', async () => (await import('../../testSupport/dotnetCliHome')).childProcessWithTestEnv());

// The parsers refuse paths under /tmp
vi.mock('../../../../core/constants', async () => ({
    ...(await vi.importActual<typeof import('../../../../core/constants')>('../../../../core/constants')),
    isSystemPath: () => false
}));

import { Solution } from '../../../../core/Solution';
import { SolutionService } from '../../../../services/solution/solutionService';
import { SolutionTreeService } from '../../../../services/solution/solutionTreeService';
import { createSolutionItem, newSolutionItemWizard } from '../../../../services/solution/actions/newSolutionItem';
import { ProjectItemsService } from '../../../../services/project/items/projectItemsService';
import { ProjectNode } from '../../../../types';
import { ownDotnetCliHomePerFile } from '../../testSupport/dotnetCliHome';

ownDotnetCliHomePerFile();

beforeEach(() => { vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined); });
afterEach(() => { vi.restoreAllMocks(); });
const fixture = path.join(__dirname, '..', '..', '..', '..', '__fixtures__', 'solution-hierarchy');

describe.each(['TestHierarchy.sln', 'TestHierarchy.slnx'])('Add New Item on the solution (%s)', fileName => {
    vi.setConfig({ testTimeout: 120000, hookTimeout: 120000 });
    let dir: string;
    let solutionFile: string;
    let solution: Solution;

    const solutionNode = async (): Promise<ProjectNode> => (await SolutionTreeService.buildSolutionTree(solution))[0];
    const folder = async (...names: string[]): Promise<ProjectNode> => {
        let node = await solutionNode();
        for (const name of names) {
            const next = (node.children ?? []).find(child => child.type === 'solutionFolder' && child.name === name);
            if (!next) throw new Error(`solution folder ${names.join('/')} not found`);
            node = next;
        }
        return node;
    };
    const itemsOf = async (...names: string[]) =>
        ((await folder(...names)).children ?? []).filter(child => child.type === 'solutionItem').map(child => child.name);
    const reload = async () => {
        solution.dispose();
        solution = new Solution(solutionFile);
        await solution.ready;
        (SolutionService.current as any).activeSolution = solution;
    };

    beforeEach(async () => {
        ui.replace = false;
        ui.questions = [];
        ui.opened = [];
        ui.errors = [];
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-newslnitem-')));
        fs.cpSync(fixture, dir, { recursive: true });
        fs.rmSync(path.join(dir, fileName === 'TestHierarchy.sln' ? 'TestHierarchy.slnx' : 'TestHierarchy.sln'));
        solutionFile = path.join(dir, fileName);
        solution = new Solution(solutionFile);
        await solution.ready;
        (SolutionService.current as any).activeSolution = solution;
    });

    afterEach(() => {
        solution.dispose();
        (SolutionService.current as any).activeSolution = undefined;
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    });

    it('offers the plain files and the solution-level templates, created in the solution folder', async () => {
        const wizard = await newSolutionItemWizard((await solutionNode()).nodeId);
        expect(wizard.kind).toBe('item');
        expect(wizard.location).toBe(dir);
        expect(wizard.templates.slice(0, 2).map(t => [t.name, t.defaultName, t.needsName])).toEqual([
            ['Text File', 'TextFile1.txt', true], ['JSON File', 'JsonFile1.json', true],
        ]);
        expect(wizard.templates.every(t => !t.language)).toBe(true);
    });

    it('on the solution: writes the file next to the solution, adds it to a new "Solution Items" folder and opens it', async () => {
        const result = await createSolutionItem((await solutionNode()).nodeId, 'builtin:json', 'shared', {});

        expect(result).toEqual({});
        const file = path.join(dir, 'shared.json');
        expect(fs.existsSync(file)).toBe(true);
        expect(ui.opened).toEqual([file]);
        await reload();
        expect(await itemsOf('Solution Items')).toEqual(['shared.json']);
        const content = fs.readFileSync(solutionFile, 'utf8');
        if (fileName.endsWith('.slnx')) {
            expect(content).toMatch(/<Folder Name="\/Solution Items\/">\s*<File Path="shared\.json" \/>/);
        } else {
            expect(content).toMatch(/"Solution Items", "Solution Items"[^\n]*\r?\n\tProjectSection\(SolutionItems\) = preProject\r?\n\t\tshared\.json = shared\.json/);
        }
    });

    it('on a nested solution folder: the file still goes next to the solution, the item into that folder', async () => {
        const result = await createSolutionItem((await folder('Web Projects', 'Shared')).nodeId, 'builtin:text', 'notes', {});

        expect(result).toEqual({});
        expect(fs.existsSync(path.join(dir, 'notes.txt'))).toBe(true);
        expect(fs.existsSync(path.join(dir, 'Web Projects'))).toBe(false);
        await reload();
        expect(await itemsOf('Web Projects', 'Shared')).toEqual(['notes.txt']);
        expect(await itemsOf('Web Projects')).toEqual(['README.md']);
    });

    it('a name already taken: asks before replacing, and keeps everything when told no', async () => {
        const result = await createSolutionItem((await folder('Tools')).nodeId, 'builtin:text', 'README.md', {});

        expect(ui.questions).toEqual(["A file with the name 'README.md' already exists. Do you want to replace it?"]);
        expect(result.error).toBe('README.md already exists');
        expect(fs.readFileSync(path.join(dir, 'README.md'), 'utf8')).not.toBe('');
        expect(ui.opened).toEqual([]);
        await reload();
        expect(await itemsOf('Tools')).toEqual([]);
    });

    it('a name already taken and replaced: the file is emptied and added once', async () => {
        ui.replace = true;
        expect(await createSolutionItem((await folder('Web Projects')).nodeId, 'builtin:text', 'README.md', {})).toEqual({});

        expect(fs.readFileSync(path.join(dir, 'README.md'), 'utf8')).toBe('');
        await reload();
        expect(await itemsOf('Web Projects')).toEqual(['README.md']);
    });

    withDotnet('runs dotnet new for a template (editorconfig) in the solution folder', async () => {
        const wizard = await newSolutionItemWizard((await solutionNode()).nodeId);
        const editorconfig = wizard.templates.find(t => t.shortName === 'editorconfig')!;
        expect(editorconfig.needsName).toBe(false);

        const result = await createSolutionItem((await solutionNode()).nodeId, editorconfig.id, '', {});

        expect(result).toEqual({});
        const file = path.join(dir, '.editorconfig');
        expect(fs.readFileSync(file, 'utf8')).toContain('root = true');
        expect(ui.opened).toEqual([file]);
        await reload();
        expect(await itemsOf('Solution Items')).toEqual(['.editorconfig']);
    });
});
