const listeners: ((session: any) => void)[] = [];
vi.mock('vscode', () => ({
    debug: {
        onDidTerminateDebugSession: (listener: (session: any) => void) => {
            listeners.push(listener);
            return { dispose: () => listeners.splice(listeners.indexOf(listener), 1) };
        },
    },
}), { virtual: true });

import { describe, expect, it, vi } from "vitest";

import { orphanedDevServers, parseProcesses, stopOrphanedDevServers } from '../../../../../services/debug/blazor/orphanedDevServer';

const APP = '/work/Blazor/WasmApp';
const gateway = (pid: number, ppid: number, dir = APP) => ({
    pid, ppid,
    args: `dotnet /home/u/.nuget/packages/microsoft.aspnetcore.components.gateway/11.0.1/build/../tools/blazor-gateway.dll --environment Development --staticWebAssets ${dir}/obj/Debug/net11.0/staticwebassets.development.json`,
});

describe('parseProcesses', () => {
    it('reads ps -eo pid=,ppid=,args=', () => {
        expect(parseProcesses('    1     0 /sbin/init splash\n 4242  4200 dotnet run --launch-profile http\n\n')).toEqual([
            { pid: 1, ppid: 0, args: '/sbin/init splash' },
            { pid: 4242, ppid: 4200, args: 'dotnet run --launch-profile http' },
        ]);
    });
});

describe('orphanedDevServers (#80)', () => {
    it('is the project\'s development server whose dotnet run is gone', () => {
        expect(orphanedDevServers([gateway(10, 1)], APP)).toEqual([10]);
    });

    it('leaves a server whose dotnet run still runs (an app started in a terminal)', () => {
        expect(orphanedDevServers([{ pid: 9, ppid: 5, args: '/usr/share/dotnet/dotnet run --launch-profile http' }, gateway(10, 9)], APP)).toEqual([]);
        expect(orphanedDevServers([{ pid: 9, ppid: 5, args: 'dotnet watch' }, gateway(10, 9)], APP)).toEqual([]);
    });

    it('leaves other projects\' servers and other processes', () => {
        expect(orphanedDevServers([gateway(10, 1, '/work/Blazor/WasmApp2'), { pid: 11, ppid: 1, args: `node ${APP}/obj/x.js` }], APP)).toEqual([]);
    });

    it('knows .NET 10\'s development server too', () => {
        expect(orphanedDevServers([{ pid: 12, ppid: 1, args: `dotnet /p/blazor-devserver.dll --applicationpath ${APP}/bin/Debug/net10.0/WasmApp.dll` }], APP)).toEqual([12]);
    });
});

describe('stopOrphanedDevServers', () => {
    const run = async (session: any, processes: { pid: number; ppid: number; args: string }[], platform: NodeJS.Platform = 'linux') => {
        const killed: number[] = [];
        const registration = stopOrphanedDevServers({ platform, list: async () => processes, kill: pid => { killed.push(pid); }, delays: [0] });
        await Promise.all(listeners.map(listener => listener(session)));
        registration.dispose();
        return killed;
    };
    const wasmSession = (projectPath: string) => ({ type: 'monovsdbg_wasm', configuration: { projectPath, cwd: '${workspaceFolder}/WasmApp' }, workspaceFolder: { uri: { fsPath: '/work/Blazor' } } });

    it('stops the server when the C# extension\'s WebAssembly debugging of the app ends', async () => {
        expect(await run(wasmSession(`${APP}/WasmApp.csproj`), [gateway(10, 1)])).toEqual([10]);
    });

    it('takes the project from ${workspaceFolder} too', async () => {
        expect(await run(wasmSession('${workspaceFolder}/WasmApp/WasmApp.csproj'), [gateway(10, 1)])).toEqual([10]);
    });

    it('without projectPath takes the cwd folder; without either does nothing', async () => {
        const session = wasmSession('');
        delete (session.configuration as { projectPath?: string }).projectPath;
        expect(await run(session, [gateway(10, 1)])).toEqual([10]);
        expect(await run({ ...session, configuration: {} }, [gateway(10, 1)])).toEqual([]);
        expect(await run({ ...session, configuration: undefined }, [gateway(10, 1)])).toEqual([]);
    });

    it('looks again after each delay until the server is orphaned, then stops; a server that cannot be stopped does not stop the others', async () => {
        const lists = [[gateway(10, 5), { pid: 5, ppid: 1, args: 'dotnet run --project WasmApp' }], [gateway(10, 1), gateway(11, 1)]];
        const killed: number[] = [];
        let listed = 0;
        const registration = stopOrphanedDevServers({
            platform: 'linux',
            list: async () => lists[listed++] ?? [],
            kill: pid => { if (pid === 10) { throw new Error('EPERM'); } killed.push(pid); },
            delays: [0, 0, 0],
        });
        await Promise.all(listeners.map(listener => listener(wasmSession(`${APP}/WasmApp.csproj`))));
        registration.dispose();
        expect(listed).toBe(2);
        expect(killed).toEqual([11]);
    });

    it('gives up after the last delay when no server is orphaned', async () => {
        let listed = 0;
        const registration = stopOrphanedDevServers({ platform: 'linux', list: async () => { listed++; return []; }, kill: () => { throw new Error('no'); }, delays: [0, 0] });
        await Promise.all(listeners.map(listener => listener(wasmSession(`${APP}/WasmApp.csproj`))));
        registration.dispose();
        expect(listed).toBe(2);
    });

    it('does nothing for other sessions or on Windows', async () => {
        expect(await run({ ...wasmSession(`${APP}/WasmApp.csproj`), type: 'coreclr' }, [gateway(10, 1)])).toEqual([]);
        expect(await run(wasmSession(`${APP}/WasmApp.csproj`), [gateway(10, 1)], 'win32')).toEqual([]);
    });
});
