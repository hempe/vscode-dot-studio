const calls: { path: string; recursive: boolean; useTrash: boolean }[] = [];
const questions: string[] = [];
let answer: string | undefined;
let noTrash = false;

vi.mock('vscode', () => ({
    workspace: {
        fs: {
            delete: async (uri: { fsPath: string }, options: { recursive: boolean; useTrash: boolean }) => {
                if (noTrash && options.useTrash) {
                    throw new Error(`Unable to delete file '${uri.fsPath}' via trash because provider does not support it.`);
                }
                calls.push({ path: uri.fsPath, ...options });
            },
        },
    },
    window: { showWarningMessage: async (message: string) => { questions.push(message); return answer; } },
}), { virtual: true });

import { beforeEach, describe, expect, it, vi } from "vitest";

import { deleteToTrash } from './deleteToTrash';

const uri = (fsPath: string) => (({
    fsPath
}) as any);

beforeEach(() => {
    calls.length = 0;
    questions.length = 0;
    answer = undefined;
    noTrash = false;
});

describe('deleteToTrash', () => {
    it('moves everything to the trash without asking when there is one', async () => {
        expect(await deleteToTrash([uri('/ws/A.cs'), uri('/ws/Models')], u => u.fsPath.endsWith('Models'))).toBe(true);
        expect(calls).toEqual([{ path: '/ws/A.cs', recursive: false, useTrash: true }, { path: '/ws/Models', recursive: true, useTrash: true }]);
        expect(questions).toEqual([]);
    });

    it('without a trash asks once for several items, and deletes them all permanently', async () => {
        noTrash = true;
        answer = 'Delete Permanently';
        expect(await deleteToTrash([uri('/ws/A.cs'), uri('/ws/B.cs')])).toBe(true);
        expect(questions).toEqual(["'A.cs' cannot be moved to the trash. Delete it permanently?"]);
        expect(calls).toEqual([{ path: '/ws/A.cs', recursive: true, useTrash: false }, { path: '/ws/B.cs', recursive: true, useTrash: false }]);
    });

    it('without a trash deletes nothing when the question is cancelled', async () => {
        noTrash = true;
        expect(await deleteToTrash([uri('/ws/A.cs'), uri('/ws/B.cs')])).toBe(false);
        expect(calls).toEqual([]);
    });

    describe('another failure than a missing trash: its own message, no offer to delete permanently (review of PR #30)', () => {
        const failing = async (error: Error, run: () => Promise<void>) => {
            const { workspace } = await vi.importMock('vscode');
            const original = workspace.fs.delete;
            workspace.fs.delete = async () => { throw error; };
            try {
                await run();
            } finally {
                workspace.fs.delete = original;
            }
        };
        const withCode = (message: string, code: string) => Object.assign(new Error(message), { code });

        it.each([
            ['a locked file (Windows)', withCode("EBUSY: resource busy or locked, unlink 'C:\\ws\\A.cs'", 'Unknown')],
            ['no permission', withCode("EPERM: operation not permitted, unlink '/ws/A.cs'", 'NoPermissions')],
            ['a file that is gone', withCode("Unable to delete nonexistent file '/ws/A.cs'", 'FileNotFound')],
        ])('%s', async (_name, error) => {
            answer = 'Delete Permanently';
            await failing(error, async () => {
                await expect(deleteToTrash([uri('/ws/A.cs'), uri('/ws/B.cs')])).rejects.toThrow(error.message);
            });
            expect(questions).toEqual([]);
        });

        it.each([
            ['VS Code\'s own message in another language', withCode("无法通过回收站删除文件 '/ws/A.cs'，因为提供程序不支持它。", 'NoPermissions')],
            ['a desktop trash that fails', withCode("Failed to move 'A.cs' to the trash (Error: no trash)", 'Unknown')],
        ])('a missing trash is still asked about: %s', async (_name, error) => {
            await failing(error, async () => {
                expect(await deleteToTrash([uri('/ws/A.cs')])).toBe(false);
            });
            expect(questions).toEqual(["'A.cs' cannot be moved to the trash. Delete it permanently?"]);
        });
    });

    it('passes on an error of the permanent delete', async () => {
        noTrash = true;
        answer = 'Delete Permanently';
        const { workspace } = await vi.importMock('vscode');
        const original = workspace.fs.delete;
        workspace.fs.delete = async () => { throw new Error('EACCES'); };
        try {
            await expect(deleteToTrash([uri('/ws/A.cs')])).rejects.toThrow('EACCES');
        } finally {
            workspace.fs.delete = original;
        }
    });
});
