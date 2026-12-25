// The Solution watches its own file (review A1-12; launch.json and tasks.json are watched by the startup state). An absolute path given to
// createFileSystemWatcher as a string is a glob: a folder named "Contoso [v2]" or "{copy}" never matches it (seen in VS Code with
// the chain's S-odd-paths.13-.18), and VS Code drops events outside the workspace for string patterns. A RelativePattern on the file's folder
// matches the file name only, whatever the folder is called.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const patterns: unknown[] = [];
let workspaceFolder: string | undefined;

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
        RelativePattern: class { constructor(public baseUri: unknown, public pattern: string) { } },
        Uri: { file: (p: string) => ({ fsPath: p }) },
        workspace: {
            createFileSystemWatcher: (pattern: unknown) => {
                patterns.push(pattern);
                return { onDidChange: () => disposable, onDidCreate: () => disposable, onDidDelete: () => disposable, dispose: () => { } };
            },
            get workspaceFolders() { return workspaceFolder ? [{ uri: { fsPath: workspaceFolder }, name: 'ws', index: 0 }] : undefined; },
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

/** Where a pattern points: the folder of a RelativePattern and its glob */
const target = (pattern: unknown) => {
    const relative = pattern as { baseUri?: { fsPath: string }; pattern?: string };
    return typeof pattern === 'string' ? { folder: undefined, glob: pattern } : { folder: relative.baseUri?.fsPath, glob: relative.pattern };
};

describe('the Solution watches its files by folder and name', () => {
    let dir: string;

    beforeEach(() => {
        patterns.length = 0;
        dir = path.join(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-watchers-'))), 'Contoso [v2] {copy}');
        fs.mkdirSync(dir);
        fs.writeFileSync(path.join(dir, 'Contoso.slnx'), '<Solution>\n  <Folder Name="/src/" />\n</Solution>\n');
        workspaceFolder = dir;
    });

    afterEach(() => {
        workspaceFolder = undefined;
        fs.rmSync(path.dirname(dir), { recursive: true, force: true });
    });

    it('a solution file whose name is glob syntax: the name matches itself (review of PR #30)', async () => {
        const file = path.join(dir, 'Contoso[old] {copy}.slnx');
        fs.renameSync(path.join(dir, 'Contoso.slnx'), file);
        const solution = new Solution(file);
        await solution.ready;
        try {
            expect(patterns.map(target)).toContainEqual({ folder: dir, glob: 'Contoso[[]old[]] [{]copy[}].slnx' });
        } finally {
            solution.dispose();
        }
    });

    it('the solution file: a pattern on its folder, not its path as a glob', async () => {
        const solution = new Solution(path.join(dir, 'Contoso.slnx'));
        await solution.ready;
        try {
            expect(patterns.map(target)).toContainEqual({ folder: dir, glob: 'Contoso.slnx' });
            expect(patterns.filter(pattern => typeof pattern === 'string')).toEqual([]);
        } finally {
            solution.dispose();
        }
    });

    it('launch.json is not the solution\'s to watch: the startup state (debug\'s startupState) owns it', async () => {
        const solution = new Solution(path.join(dir, 'Contoso.slnx'));
        await solution.ready;
        try {
            expect(patterns.map(target).filter(watched => /launch\.json/.test(String(watched.glob)))).toEqual([]);
        } finally {
            solution.dispose();
        }
    });
});
