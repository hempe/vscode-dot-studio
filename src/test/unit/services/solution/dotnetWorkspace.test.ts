// The context key behind F5/Ctrl+F5 and the Solution Explorer is set from what the folders hold (review A7-9)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', () => ({ workspace: {}, window: {}, commands: {} }));

import { workspaceHasDotnetFiles } from '../../../../services/solution/dotnetWorkspace';

describe('workspaceHasDotnetFiles', () => {
    let dir: string;
    beforeEach(() => { dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-ws-'))); });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

    it('is false for a folder without .NET files', async () => {
        fs.writeFileSync(path.join(dir, 'package.json'), '{}');
        expect(await workspaceHasDotnetFiles([dir])).toBe(false);
        expect(await workspaceHasDotnetFiles([])).toBe(false);
    });

    it('is true with a solution in the folder or a few folders down', async () => {
        fs.mkdirSync(path.join(dir, 'src'));
        fs.writeFileSync(path.join(dir, 'src', 'App.slnx'), '<Solution />');
        expect(await workspaceHasDotnetFiles([dir])).toBe(true);
    });

    // #142: solutions only in subfolders open nothing by themselves, but the user can open one: still a .NET folder
    it('is true with several solutions only in subfolders, the folder Open Solution... picks from', async () => {
        fs.mkdirSync(path.join(dir, 'one'));
        fs.mkdirSync(path.join(dir, 'two'));
        fs.writeFileSync(path.join(dir, 'one', 'One.sln'), '');
        fs.writeFileSync(path.join(dir, 'two', 'Two.slnx'), '<Solution />');
        expect(await workspaceHasDotnetFiles([dir])).toBe(true);
    });

    it('is true with a project file in the folder and no solution', async () => {
        fs.writeFileSync(path.join(dir, 'App.fsproj'), '<Project />');
        expect(await workspaceHasDotnetFiles([dir])).toBe(true);
    });

    it('is true with project files only in subfolders, as the temporary solution finds them (#84)', async () => {
        fs.mkdirSync(path.join(dir, 'src', 'Api'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'src', 'Api', 'Api.csproj'), '<Project />');
        expect(await workspaceHasDotnetFiles([dir])).toBe(true);
    });

    it('is false for a project file deeper than the temporary solution looks, or in build output', async () => {
        fs.mkdirSync(path.join(dir, 'a', 'b', 'c', 'd'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'a', 'b', 'c', 'd', 'Deep.csproj'), '<Project />');
        fs.mkdirSync(path.join(dir, 'node_modules', 'x'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'node_modules', 'x', 'X.csproj'), '<Project />');
        expect(await workspaceHasDotnetFiles([dir])).toBe(false);
    });

    it('is true when one of several folders qualifies', async () => {
        const other = fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-ws2-'));
        try {
            fs.writeFileSync(path.join(other, 'App.sln'), '');
            expect(await workspaceHasDotnetFiles([dir, other])).toBe(true);
        } finally {
            fs.rmSync(other, { recursive: true, force: true });
        }
    });
});
