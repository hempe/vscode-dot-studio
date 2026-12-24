// Paste into the folder the item came from, as in Visual Studio: a copy gets "Name - Copy.cs" (no question about replacing the item
// with itself), a cut leaves everything as it was
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const questions: string[] = [];
const errors: string[] = [];

vi.mock('vscode', () => {
    const nodeFs = require('fs');
    return {
        Uri: { file: (p: string) => ({ fsPath: p }) },
        FileType: { File: 1, Directory: 2 },
        EventEmitter: class { event = () => ({ dispose: () => { } }); fire() { } dispose() { } },
        workspace: {
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
            fs: {
                stat: async (uri: any) => ({ type: nodeFs.statSync(uri.fsPath).isDirectory() ? 2 : 1 }),
                rename: async (from: any, to: any) => nodeFs.renameSync(from.fsPath, to.fsPath),
                copy: async (from: any, to: any) => nodeFs.cpSync(from.fsPath, to.fsPath, { recursive: true }),
            },
        },
        window: {
            showWarningMessage: async (message: string) => { questions.push(message); return undefined; },
            showErrorMessage: async (message: string) => { errors.push(message); return undefined; },
            showInformationMessage: async () => undefined,
        },
        l10n: { t: (message: string, ...args: unknown[]) => message.replace(/\{(\d+)\}/g, (_m, i) => String(args[Number(i)])) },
    };
}, { virtual: true });
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));

import { pasteOne } from '../../../../services/solution/actions/fileActions';

describe('pasteOne into the folder the item came from', () => {
    let dir: string;
    beforeEach(() => {
        questions.length = 0;
        errors.length = 0;
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paste-same-'));
        fs.writeFileSync(path.join(dir, 'Program.cs'), 'class Program { }');
    });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    it('a copy becomes "Program - Copy.cs" without asking', async () => {
        const result = await pasteOne(path.join(dir, 'Program.cs'), dir, 'copy');
        expect(result).toBe(path.join(dir, 'Program - Copy.cs'));
        expect(fs.readFileSync(path.join(dir, 'Program - Copy.cs'), 'utf8')).toBe('class Program { }');
        expect(fs.existsSync(path.join(dir, 'Program.cs'))).toBe(true);
        expect(questions).toEqual([]);
    });

    it('a second copy becomes "Program - Copy (2).cs"', async () => {
        await pasteOne(path.join(dir, 'Program.cs'), dir, 'copy');
        const result = await pasteOne(path.join(dir, 'Program.cs'), dir, 'copy');
        expect(result).toBe(path.join(dir, 'Program - Copy (2).cs'));
    });

    it('a folder copy becomes "Models - Copy" with its files', async () => {
        fs.mkdirSync(path.join(dir, 'Models'));
        fs.writeFileSync(path.join(dir, 'Models', 'Order.cs'), '');
        const result = await pasteOne(path.join(dir, 'Models'), dir, 'copy');
        expect(result).toBe(path.join(dir, 'Models - Copy'));
        expect(fs.existsSync(path.join(dir, 'Models - Copy', 'Order.cs'))).toBe(true);
    });

    it('a folder into itself or a folder inside it is refused, as in Visual Studio, and nothing is copied', async () => {
        fs.mkdirSync(path.join(dir, 'Models', 'Inner'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'Models', 'Order.cs'), '');
        for (const target of [path.join(dir, 'Models'), path.join(dir, 'Models', 'Inner')]) {
            for (const operation of ['copy', 'cut'] as const) {
                errors.length = 0;
                expect(await pasteOne(path.join(dir, 'Models'), target, operation)).toBeUndefined();
                expect(errors).toEqual(["Cannot paste 'Models': the destination folder is a subfolder of the source folder."]);
            }
        }
        expect(fs.readdirSync(path.join(dir, 'Models')).sort()).toEqual(['Inner', 'Order.cs']);
        expect(fs.readdirSync(path.join(dir, 'Models', 'Inner'))).toEqual([]);
    });

    it('a cut changes nothing and asks nothing', async () => {
        const result = await pasteOne(path.join(dir, 'Program.cs'), dir, 'cut');
        expect(result).toBeUndefined();
        expect(fs.readdirSync(dir)).toEqual(['Program.cs']);
        expect(questions).toEqual([]);
    });

    it('into another folder with the same name it still asks to replace', async () => {
        const other = path.join(dir, 'Other');
        fs.mkdirSync(other);
        fs.writeFileSync(path.join(other, 'Program.cs'), 'old');
        const result = await pasteOne(path.join(dir, 'Program.cs'), other, 'copy');
        expect(result).toBeUndefined();
        expect(questions).toHaveLength(1);
        expect(fs.readFileSync(path.join(other, 'Program.cs'), 'utf8')).toBe('old');
    });
});
