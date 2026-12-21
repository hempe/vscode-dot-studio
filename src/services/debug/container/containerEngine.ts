/**
 * The container engine: Docker, else Podman (Visual Studio's "Container runtime: Auto"), or the one `shinobi.containers.engine` names.
 * Both take the same build, run, exec and port arguments. No vscode here: the program runner is passed in.
 */

export type ContainerEngine = 'docker' | 'podman';
export type EngineSetting = 'auto' | ContainerEngine;
/** running: `info` answers; stopped: installed, but its daemon or machine does not answer; missing: not on the PATH */
export type EngineState = 'running' | 'stopped' | 'missing';

export type EngineChoice =
    | { engine: ContainerEngine; problem?: undefined }
    | { engine?: ContainerEngine; problem: 'notRunning' | 'notInstalled' };

export type ExecFile = (file: string, args: string[], options: { timeout: number; windowsHide?: boolean }) => Promise<{ stdout: string; stderr: string }>;

const ENGINES: readonly ContainerEngine[] = ['docker', 'podman'];

/** The engine to use; with a problem when none runs (the one installed is named, so the message can say which to start) */
export async function chooseEngine(setting: EngineSetting, probe: (engine: ContainerEngine) => Promise<EngineState>): Promise<EngineChoice> {
    if (setting === 'docker' || setting === 'podman') {
        const state = await probe(setting);
        return state === 'running' ? { engine: setting } : { engine: setting, problem: state === 'stopped' ? 'notRunning' : 'notInstalled' };
    }
    const found: Partial<Record<ContainerEngine, EngineState>> = {};
    for (const engine of ENGINES) {
        found[engine] = await probe(engine);
        if (found[engine] === 'running') {
            return { engine };
        }
    }
    const installed = ENGINES.find(engine => found[engine] === 'stopped');
    return installed ? { engine: installed, problem: 'notRunning' } : { problem: 'notInstalled' };
}

/** Whether the engine answers (`<engine> info`) */
export async function probeEngine(engine: ContainerEngine, exec: ExecFile): Promise<EngineState> {
    try {
        await exec(engine, ['info'], { timeout: 30000, windowsHide: true });
        return 'running';
    } catch (error) {
        return (error as { code?: unknown }).code === 'ENOENT' ? 'missing' : 'stopped';
    }
}

/** The architecture of the engine's Linux (`x86_64`, `aarch64` from Docker; `amd64`, `arm64` from Podman) */
export async function engineArchitecture(engine: ContainerEngine, exec: ExecFile): Promise<string> {
    const format = engine === 'podman' ? '{{.Host.Arch}}' : '{{.Architecture}}';
    const { stdout } = await exec(engine, ['info', '--format', format], { timeout: 30000, windowsHide: true });
    return stdout.trim();
}

/**
 * netcoredbg's release for the debugger in the container. Pinned to 3.1.2-1054: later builds need glibc 2.38, which .NET 8's Debian 12
 * images (2.36) do not have (probed 2026-12-21). There is no build for Alpine's musl.
 */
export const NETCOREDBG_VERSION = '3.1.2-1054';

export function netcoredbgAsset(architecture: string): string | undefined {
    const arch = architecture.toLowerCase();
    if (arch === 'x86_64' || arch === 'amd64') {
        return 'netcoredbg-linux-amd64.tar.gz';
    }
    if (arch === 'aarch64' || arch === 'arm64') {
        return 'netcoredbg-linux-arm64.tar.gz';
    }
    return undefined;
}

export const netcoredbgUrl = (asset: string) => `https://github.com/Samsung/netcoredbg/releases/download/${NETCOREDBG_VERSION}/${asset}`;
