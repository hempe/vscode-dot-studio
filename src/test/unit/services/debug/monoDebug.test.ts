import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from 'crypto';

const mockShowWarning = vi.fn();
const mockShowError = vi.fn();
const mockExecuteCommand = vi.fn();
const mockGetExtension = vi.fn();
const mockWithProgress = vi.fn();
const extensionListeners: Array<() => void> = [];

vi.mock('vscode', () => ({
    window: {
        showWarningMessage: (...args: unknown[]) => mockShowWarning(...args),
        showErrorMessage: (...args: unknown[]) => mockShowError(...args),
        withProgress: (...args: unknown[]) => mockWithProgress(...args),
    },
    commands: { executeCommand: (...args: unknown[]) => mockExecuteCommand(...args) },
    extensions: {
        getExtension: (...args: unknown[]) => mockGetExtension(...args),
        onDidChange: (listener: () => void) => {
            extensionListeners.push(listener);
            return { dispose: () => extensionListeners.splice(extensionListeners.indexOf(listener), 1) };
        },
    },
    ProgressLocation: { Notification: 15 },
    Uri: { file: (fsPath: string) => ({ scheme: 'file', fsPath }) },
}));

vi.mock('child_process', () => ({
    execFile: (_cmd: string, _args: string[], callback: (error: Error | null, stdout: string, stderr: string) => void) =>
        callback(null, 'Mono JIT compiler version 6.12', ''),
}));

const mockDownload = vi.fn();
vi.mock('../../../../services/grpc/download', async () => {
    const actual = await vi.importActual<typeof import('../../../../services/grpc/download')>('../../../../services/grpc/download');
    return { ...actual, download: (...args: unknown[]) => mockDownload(...args) };
});

import * as fs from 'fs';
import {
    ensureMonoDebugging, splitArguments, MONO_DEBUG_EXTENSION, MONO_DEBUG_OPEN_VSX_PAGE, MONO_DEBUG_VSIX_URL,
} from '../../../../services/debug/monoDebug';

describe('splitArguments', () => {
    it('splits on spaces and keeps quoted text together', () => {
        expect(splitArguments('--verbose "two words" -x=1')).toEqual(['--verbose', 'two words', '-x=1']);
    });

    it('gives no arguments for nothing', () => {
        expect(splitArguments(undefined)).toEqual([]);
        expect(splitArguments('   ')).toEqual([]);
    });
});

describe('ensureMonoDebugging installs Mono Debug', () => {
    let installed: boolean;
    let installedFrom: { path: string; bytes: Buffer } | undefined;

    beforeEach(() => {
        vi.clearAllMocks();
        extensionListeners.length = 0;
        installed = false;
        installedFrom = undefined;
        mockGetExtension.mockImplementation(() => installed ? { id: MONO_DEBUG_EXTENSION } : undefined);
        mockShowWarning.mockImplementation((_message: string, install: string) => Promise.resolve(install));
        mockWithProgress.mockImplementation((_options: unknown, task: (progress: unknown, token: unknown) => Promise<unknown>) =>
            task({ report: vi.fn() }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: vi.fn() }) }));
        mockExecuteCommand.mockImplementation((command: string, arg: unknown) => {
            if (command !== 'workbench.extensions.installExtension') {
                return Promise.resolve();
            }
            if (typeof arg === 'string') {
                // Microsoft's VS Code: the Marketplace no longer has it
                return Promise.reject(new Error(`Extension '${arg}' not found.`));
            }
            const fsPath = (arg as { fsPath: string }).fsPath;
            installedFrom = { path: fsPath, bytes: fs.readFileSync(fsPath) };
            installed = true;
            return Promise.resolve();
        });
    });

    it('installs by ID when the gallery has it (VSCodium, Open VSX)', async () => {
        mockExecuteCommand.mockImplementation(() => {
            installed = true;
            return Promise.resolve();
        });
        expect(await ensureMonoDebugging()).toBe(true);
        expect(mockExecuteCommand).toHaveBeenCalledWith('workbench.extensions.installExtension', MONO_DEBUG_EXTENSION);
        expect(mockDownload).not.toHaveBeenCalled();
    });

    // The command resolves when the extension is installed; the extension host learns of it a moment later (extensions.onDidChange)
    const registerLater = () => setTimeout(() => {
        installed = true;
        [...extensionListeners].forEach(listener => listener());
    }, 20);

    it('waits for the extension host to see an extension installed by ID, and downloads nothing', async () => {
        mockExecuteCommand.mockImplementation(() => {
            registerLater();
            return Promise.resolve();
        });
        expect(await ensureMonoDebugging()).toBe(true);
        expect(mockDownload).not.toHaveBeenCalled();
        expect(extensionListeners).toHaveLength(0);
    });

    it('waits for the extension host to see the installed .vsix', async () => {
        const vsix = Buffer.from('vsix');
        mockDownload.mockResolvedValue(vsix);
        mockExecuteCommand.mockImplementation((_command: string, arg: unknown) => {
            if (typeof arg === 'string') {
                return Promise.reject(new Error(`Extension '${arg}' not found.`));
            }
            registerLater();
            return Promise.resolve();
        });
        expect(await ensureMonoDebugging({ expectedSha256: createHash('sha256').update(vsix).digest('hex') })).toBe(true);
    });

    it('downloads the pinned .vsix from Open VSX with progress when installing by ID fails, and installs the file', async () => {
        const vsix = Buffer.from('the real vsix');
        const sha = createHash('sha256').update(vsix).digest('hex');
        mockDownload.mockResolvedValue(vsix);

        expect(await ensureMonoDebugging({ expectedSha256: sha })).toBe(true);

        expect(mockWithProgress).toHaveBeenCalledTimes(1);
        expect(mockDownload).toHaveBeenCalledWith(MONO_DEBUG_VSIX_URL, expect.objectContaining({ token: expect.anything() }));
        expect(installedFrom?.bytes.equals(vsix)).toBe(true);
        expect(installedFrom?.path).toMatch(/\.vsix$/);
        expect(fs.existsSync(installedFrom!.path)).toBe(false); // the temp file is removed afterwards
        expect(mockShowError).not.toHaveBeenCalled();
    });

    it('also downloads when installing by ID "succeeds" but the extension is still missing', async () => {
        const vsix = Buffer.from('vsix');
        mockDownload.mockResolvedValue(vsix);
        mockExecuteCommand.mockImplementation((_command: string, arg: unknown) => {
            if (typeof arg !== 'string') {
                installed = true;
            }
            return Promise.resolve();
        });
        expect(await ensureMonoDebugging({ expectedSha256: createHash('sha256').update(vsix).digest('hex'), extensionWaitMs: 50 })).toBe(true);
        expect(mockDownload).toHaveBeenCalledTimes(1);
    });

    it('pins the SHA-256 of Open VSX 0.16.3 by default', async () => {
        mockDownload.mockResolvedValue(Buffer.from('not the real vsix'));
        expect(await ensureMonoDebugging()).toBe(false);
        expect(installedFrom).toBeUndefined();
        expect(mockShowError).toHaveBeenCalledWith(expect.stringContaining('SHA-256'));
    });

    it('installs nothing and says so when the hash does not match', async () => {
        mockDownload.mockResolvedValue(Buffer.from('tampered'));
        expect(await ensureMonoDebugging({ expectedSha256: '0'.repeat(64) })).toBe(false);
        expect(installedFrom).toBeUndefined();
        expect(mockExecuteCommand).not.toHaveBeenCalledWith('workbench.extensions.installExtension', expect.objectContaining({ fsPath: expect.any(String) }));
        expect(mockShowError).toHaveBeenCalledTimes(1);
        expect(mockShowError.mock.calls[0][0]).toContain('SHA-256');
    });

    it('names the Open VSX page when the download fails', async () => {
        mockDownload.mockRejectedValue(new Error('getaddrinfo ENOTFOUND open-vsx.org'));
        expect(await ensureMonoDebugging()).toBe(false);
        expect(installedFrom).toBeUndefined();
        expect(mockShowError).toHaveBeenCalledTimes(1);
        expect(mockShowError.mock.calls[0][0]).toContain(MONO_DEBUG_OPEN_VSX_PAGE);
        expect(mockShowError.mock.calls[0][0]).toContain('ENOTFOUND');
    });

    it('stays quiet when the download is cancelled', async () => {
        const { DownloadCancelled } = await vi.importActual<typeof import('../../../../services/grpc/download')>('../../../../services/grpc/download');
        mockDownload.mockRejectedValue(new DownloadCancelled());
        expect(await ensureMonoDebugging()).toBe(false);
        expect(mockShowError).not.toHaveBeenCalled();
    });

    it('does nothing when the user does not choose Install', async () => {
        mockShowWarning.mockResolvedValue(undefined);
        expect(await ensureMonoDebugging()).toBe(false);
        expect(mockExecuteCommand).not.toHaveBeenCalled();
        expect(mockDownload).not.toHaveBeenCalled();
    });
});
