const mockExecFile = vi.fn();
vi.mock('child_process', () => ({ execFile: (...args: unknown[]) => mockExecFile(...args) }));

/**
 * The picker (createQuickPick): it opens at once, busy, while the processes are listed. `answer` runs when the items arrive and
 * accepts an item (its index) or closes the picker (undefined); `closeEarly` closes it while the listing still runs.
 */
interface FakePick {
    items: unknown[]; selectedItems: unknown[]; busy: boolean; busyWhenShown?: boolean; title?: string; placeholder?: string; matchOnDescription?: boolean; matchOnDetail?: boolean;
    show: Mock; dispose: Mock; hide(): void;
    onDidHide(handler: () => void): { dispose(): void }; onDidAccept(handler: () => void): { dispose(): void };
}
let answer: (pick: FakePick) => number | undefined = () => undefined;
let closeEarly = false;
/** Enter pressed while the list is still loading (nothing to select yet) */
let acceptEarly = false;
let pick: FakePick | undefined;
const mockCreateQuickPick = vi.fn(() => {
    const hide: Array<() => void> = [];
    const accept: Array<() => void> = [];
    let items: unknown[] = [];
    const fake: FakePick = {
        get items() { return items; },
        set items(value: unknown[]) {
            items = value;
            const index = answer(fake);
            if (index === undefined) {
                fake.hide();
            } else {
                fake.selectedItems = [value[index]];
                accept.forEach(h => h());
            }
        },
        selectedItems: [], busy: false,
        show: vi.fn(() => {
            fake.busyWhenShown = fake.busy;
            if (acceptEarly) { accept.forEach(h => h()); }
            if (closeEarly) { fake.hide(); }
        }),
        dispose: vi.fn(),
        hide: () => hide.forEach(h => h()),
        onDidHide: h => { hide.push(h); return { dispose() { } }; },
        onDidAccept: h => { accept.push(h); return { dispose() { } }; },
    };
    pick = fake;
    return fake;
});
const mockStartDebugging = vi.fn();
const mockInfo = vi.fn();
const mockWarning = vi.fn();
const mockError = vi.fn();
let csharp = true;
vi.mock('vscode', () => ({
    window: {
        createQuickPick: () => mockCreateQuickPick(),
        showInformationMessage: (...args: unknown[]) => mockInfo(...args),
        showWarningMessage: (...args: unknown[]) => mockWarning(...args),
        showErrorMessage: (...args: unknown[]) => mockError(...args),
    },
    debug: { startDebugging: (...args: unknown[]) => mockStartDebugging(...args) },
    env: { uriScheme: 'vscode' },
}));
vi.mock('../../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));
vi.mock('../../../../../services/solution/workspaceFolders', () => ({ solutionWorkspaceFolder: () => ({ name: 'folder' }) }));
vi.mock('../../../../../services/shared/csharpExtensionCheck', () => ({
    hasCSharpExtension: () => csharp,
    recommendedCSharpExtension: () => 'ms-dotnettools.csharp',
}));
// Microsoft's C# extension: a coreclr attach (with the host, its own type: csharpBackend.test.ts)
vi.mock('../../../../../services/shared/csharpBackend', () => ({ csharpDebugType: () => 'coreclr' }));

import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { attachToProcess } from '../../../../../services/debug/attach/attachToProcess';

type Callback = (error: Error | null, stdout?: string) => void;

/** Answers the process listing (ps or PowerShell) and the port listing (ss, lsof or netstat) */
function listings(processes: string | Error, ports: string | Error | { ss: string; lsof: string }): void {
    mockExecFile.mockImplementation((file: string, _args: string[], _options: unknown, callback: Callback) => {
        const result = /^(ps|powershell\.exe)$/.test(file) ? processes : typeof ports === 'object' && !(ports instanceof Error) ? ports[file === 'lsof' ? 'lsof' : 'ss'] : ports;
        if (result instanceof Error) {
            callback(result);
        } else {
            callback(null, result);
        }
    });
}

beforeEach(() => {
    vi.clearAllMocks();
    csharp = true;
    answer = () => undefined;
    closeEarly = false;
    acceptEarly = false;
    pick = undefined;
});

// The listing format depends on the platform, so these tests run on the POSIX format only
const posix = process.platform === 'win32' ? describe.skip : describe;

posix('attachToProcess', () => {
    it('attaches coreclr to the picked process', async () => {
        // Linux asks ss, macOS lsof: each answers in its own format
        listings('  900   1 dotnet /srv/Shop.Web.dll\n', {
            ss: 'LISTEN 0 512 127.0.0.1:5181 0.0.0.0:* users:(("dotnet",pid=900,fd=1))\n',
            lsof: 'p900\nn127.0.0.1:5181\n',
        });
        answer = () => 0;
        mockStartDebugging.mockResolvedValue(true);

        await attachToProcess();

        expect(pick!.show).toHaveBeenCalled();
        expect(pick!.busyWhenShown).toBe(true);
        expect((pick!.items[0] as { label: string }).label).toBe('Shop.Web (pid 900) :5181');
        expect(pick).toMatchObject({ matchOnDescription: true, matchOnDetail: true, busy: false });
        expect(pick!.dispose).toHaveBeenCalled();
        expect(mockStartDebugging).toHaveBeenCalledWith({ name: 'folder' }, {
            name: 'Attach: Shop.Web (pid 900) :5181', type: 'coreclr', request: 'attach', processId: 900,
        });
    });

    it('still lists the processes when the port listing fails', async () => {
        listings('  900   1 dotnet /srv/Shop.Web.dll\n', new Error('ss missing'));
        await attachToProcess();

        expect((pick!.items[0] as { label: string }).label).toBe('Shop.Web (pid 900)');
        expect(mockStartDebugging).not.toHaveBeenCalled();
    });

    it('opens the picker before the listing ends (PowerShell takes seconds the first time) and stops when it is closed meanwhile', async () => {
        listings('  900   1 dotnet /srv/Shop.Web.dll\n', '');
        closeEarly = true;

        await attachToProcess();

        expect(pick!.items).toEqual([]);
        expect(mockInfo).not.toHaveBeenCalled();
        expect(mockError).not.toHaveBeenCalled();
        expect(mockStartDebugging).not.toHaveBeenCalled();
    });

    it('ignores Enter while the list is loading, so the picker stays open for the pick (#37)', async () => {
        listings('  900   1 dotnet /srv/Shop.Web.dll\n', '');
        acceptEarly = true;
        answer = () => 0;
        mockStartDebugging.mockResolvedValue(true);

        await attachToProcess();

        expect(mockStartDebugging).toHaveBeenCalledWith({ name: 'folder' }, expect.objectContaining({ processId: 900 }));
    });

    it('gives the listing time (a first PowerShell on a busy machine took over 15 s)', async () => {
        listings('  900   1 dotnet /srv/Shop.Web.dll\n', '');
        await attachToProcess();
        const listing = mockExecFile.mock.calls.find(call => /^(ps|powershell\.exe)$/.test(call[0]));
        expect(listing![2].timeout).toBeGreaterThanOrEqual(60000);
    });

    it('says the listing timed out in plain words', async () => {
        listings(Object.assign(new Error('Command failed: ps -ww -eo pid=,ppid=,args='), { killed: true, signal: 'SIGTERM' }), '');
        await attachToProcess();
        expect(mockError).toHaveBeenCalledWith(expect.stringMatching(/did not answer within 60 seconds/));
        expect(pick!.dispose).toHaveBeenCalled();
    });

    it('tells to start the app first when nothing runs', async () => {
        listings('  1   0 /sbin/init\n', '');
        await attachToProcess();
        expect(mockInfo).toHaveBeenCalledWith(expect.stringContaining('Start the app first'));
        expect(pick!.items).toEqual([]);
        expect(pick!.dispose).toHaveBeenCalled();
    });

    it('reports a failing process listing', async () => {
        listings(new Error('ps failed'), '');
        await attachToProcess();
        expect(mockError).toHaveBeenCalledWith(expect.stringContaining('ps failed'));
    });

    it('recommends the C# extension when there is none', async () => {
        csharp = false;
        await attachToProcess();
        expect(mockWarning).toHaveBeenCalledWith(expect.stringContaining('ms-dotnettools.csharp'));
        expect(mockExecFile).not.toHaveBeenCalled();
        expect(mockCreateQuickPick).not.toHaveBeenCalled();
    });
});
