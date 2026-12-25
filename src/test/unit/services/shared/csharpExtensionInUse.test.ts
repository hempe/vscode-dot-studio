const installed: Record<string, { id: string; isActive: boolean }> = {};
const editor = { uriScheme: 'vscode' };
vi.mock('vscode', () => ({
    extensions: { getExtension: (id: string) => installed[id] },
    workspace: { getConfiguration: () => ({ get: () => undefined }) },
    window: {},
    env: { get uriScheme() { return editor.uriScheme; } },
}), { virtual: true });

import { beforeEach, describe, expect, it, vi } from "vitest";

import { csharpExtensionInUse, startCSharpExtension } from '../../../../services/shared/csharpExtensionCheck';

describe('csharpExtensionInUse', () => {
    beforeEach(() => { for (const id of Object.keys(installed)) delete installed[id]; });

    it('takes the C# extension that runs when both are installed (Open VSX active, Microsoft not): activating the other fails, its commands exist', () => {
        installed['ms-dotnettools.csharp'] = { id: 'ms-dotnettools.csharp', isActive: false };
        installed['muhammad-sammy.csharp'] = { id: 'muhammad-sammy.csharp', isActive: true };
        expect(csharpExtensionInUse()?.id).toBe('muhammad-sammy.csharp');
    });

    it('takes the one for the editor first when none runs yet (Microsoft\'s in VS Code, the Open VSX one elsewhere), and the only one installed', () => {
        installed['ms-dotnettools.csharp'] = { id: 'ms-dotnettools.csharp', isActive: false };
        installed['muhammad-sammy.csharp'] = { id: 'muhammad-sammy.csharp', isActive: false };
        expect(csharpExtensionInUse()?.id).toBe('ms-dotnettools.csharp');
        // Code - OSS, VSCodium: Microsoft's debugger refuses to run there; starting it first made it win (probe/both-csharp-extensions)
        editor.uriScheme = 'code-oss';
        expect(csharpExtensionInUse()?.id).toBe('muhammad-sammy.csharp');
        editor.uriScheme = 'vscode';
        delete installed['ms-dotnettools.csharp'];
        expect(csharpExtensionInUse()?.id).toBe('muhammad-sammy.csharp');
        delete installed['muhammad-sammy.csharp'];
        expect(csharpExtensionInUse()).toBeUndefined();
    });
});

describe('startCSharpExtension', () => {
    beforeEach(() => { for (const id of Object.keys(installed)) delete installed[id]; });

    it('takes the other C# extension when starting the first fails because the other is starting (its commands exist already)', async () => {
        installed['ms-dotnettools.csharp'] = { id: 'ms-dotnettools.csharp', isActive: false, activate: async () => { throw new Error("command 'csharp.changeProjectContext' already exists"); } } as never;
        installed['muhammad-sammy.csharp'] = { id: 'muhammad-sammy.csharp', isActive: false, activate: async () => ({ name: 'open-vsx' }) } as never;
        expect(await startCSharpExtension()).toEqual({ name: 'open-vsx' });
    });

    it('returns the running one\'s exports without starting anything, and undefined without a C# extension', async () => {
        const activate = vi.fn();
        installed['ms-dotnettools.csharp'] = { id: 'ms-dotnettools.csharp', isActive: true, exports: { name: 'ms' }, activate } as never;
        expect(await startCSharpExtension()).toEqual({ name: 'ms' });
        expect(activate).not.toHaveBeenCalled();
        delete installed['ms-dotnettools.csharp'];
        expect(await startCSharpExtension()).toBeUndefined();
    });
});
