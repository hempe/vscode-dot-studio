vi.mock('vscode', () => ({}), { virtual: true });
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));
vi.mock('../../../../services/debug/startupState', () => ({ startupState: { project: () => null } }));
vi.mock('../../../../services/solution/workspaceFolders', () => ({ solutionWorkspaceFolder: () => undefined }));

import { describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { efScriptPath, readGeneratedScript, vscodeDeps } from '../../../../services/entityFramework/efCommands';

// Issue #34: the script went to a fixed os.tmpdir()/shinobi-ef/<name>.sql, which another user could plant as a link
describe('the file of Generate SQL Script', () => {
    const root = path.join(os.tmpdir(), `shinobi-dotnet-${os.userInfo().username}`);

    it('is in a new folder of this user only, not at a guessable path in the shared temp folder', () => {
        const first = efScriptPath('Web-Initial-AddTitle.sql');
        const second = efScriptPath('Web-Initial-AddTitle.sql');
        try {
            expect(path.basename(first)).toBe('Web-Initial-AddTitle.sql');
            expect(path.dirname(first)).not.toBe(path.dirname(second));
            expect(path.dirname(path.dirname(first))).toBe(path.join(root, 'ef'));
            if (process.platform !== 'win32') {
                expect(fs.statSync(path.dirname(first)).mode & 0o777).toBe(0o700);
            }
        } finally {
            fs.rmSync(path.dirname(first), { recursive: true, force: true });
            fs.rmSync(path.dirname(second), { recursive: true, force: true });
        }
    });

    it('is where Generate SQL Script really writes: the command uses the private folder, not a path of its own (#34)', () => {
        const first = vscodeDeps.scriptPath('Web-Initial-AddTitle.sql');
        const second = vscodeDeps.scriptPath('Web-Initial-AddTitle.sql');
        try {
            expect(path.basename(first)).toBe('Web-Initial-AddTitle.sql');
            expect(path.dirname(first)).not.toBe(path.dirname(second));
            expect(path.dirname(path.dirname(first))).toBe(path.join(root, 'ef'));
        } finally {
            fs.rmSync(path.dirname(first), { recursive: true, force: true });
            fs.rmSync(path.dirname(second), { recursive: true, force: true });
        }
    });

    it('is read without its byte order mark and its folder is removed', async () => {
        const file = efScriptPath('Web-0-AddTitle.sql');
        const content = await readGeneratedScript(file, async () => { await fs.promises.writeFile(file, '﻿CREATE TABLE x;'); });
        expect(content).toBe('CREATE TABLE x;');
        expect(fs.existsSync(path.dirname(file))).toBe(false);
    });

    it('has its folder removed also when dotnet ef fails', async () => {
        const file = efScriptPath('Web-0-AddTitle.sql');
        await expect(readGeneratedScript(file, async () => {
            await fs.promises.writeFile(file, 'partial');
            throw new Error('Build failed');
        })).rejects.toThrow('Build failed');
        expect(fs.existsSync(path.dirname(file))).toBe(false);
    });
});
