import { chooseEngine, ContainerEngine, EngineState, engineArchitecture, netcoredbgAsset, probeEngine } from './containerEngine';

const states = (docker: EngineState, podman: EngineState) => {
    const asked: ContainerEngine[] = [];
    const probe = async (engine: ContainerEngine) => {
        asked.push(engine);
        return engine === 'docker' ? docker : podman;
    };
    return { probe, asked };
};

describe('chooseEngine', () => {
    it('takes Docker when it runs, without asking Podman', async () => {
        const { probe, asked } = states('running', 'running');
        expect(await chooseEngine('auto', probe)).toEqual({ engine: 'docker' });
        expect(asked).toEqual(['docker']);
    });

    it('takes Podman where Docker is not installed or not running', async () => {
        expect(await chooseEngine('auto', states('missing', 'running').probe)).toEqual({ engine: 'podman' });
        expect(await chooseEngine('auto', states('stopped', 'running').probe)).toEqual({ engine: 'podman' });
    });

    it('says which one is installed but not running, Docker first', async () => {
        expect(await chooseEngine('auto', states('stopped', 'stopped').probe)).toEqual({ engine: 'docker', problem: 'notRunning' });
        expect(await chooseEngine('auto', states('missing', 'stopped').probe)).toEqual({ engine: 'podman', problem: 'notRunning' });
        expect(await chooseEngine('auto', states('missing', 'missing').probe)).toEqual({ problem: 'notInstalled' });
    });

    it('uses the engine the setting names, and only that one', async () => {
        const { probe, asked } = states('running', 'running');
        expect(await chooseEngine('podman', probe)).toEqual({ engine: 'podman' });
        expect(asked).toEqual(['podman']);
        expect(await chooseEngine('docker', states('missing', 'running').probe)).toEqual({ engine: 'docker', problem: 'notInstalled' });
        expect(await chooseEngine('docker', states('stopped', 'running').probe)).toEqual({ engine: 'docker', problem: 'notRunning' });
    });

    it('treats an unknown setting as auto', async () => {
        expect(await chooseEngine('nerdctl' as never, states('missing', 'running').probe)).toEqual({ engine: 'podman' });
    });
});

describe('probeEngine', () => {
    const exec = (result: Error & { code?: string | number } | string) => jest.fn(async () => {
        if (typeof result !== 'string') throw result;
        return { stdout: result, stderr: '' };
    });

    it('is running when `info` answers, stopped when it fails, missing when there is no such program', async () => {
        const ok = exec('29.0.1');
        expect(await probeEngine('podman', ok)).toBe('running');
        expect(ok).toHaveBeenCalledWith('podman', ['info'], expect.objectContaining({ timeout: expect.any(Number) }));
        expect(await probeEngine('docker', exec(Object.assign(new Error('Cannot connect to the Docker daemon'), { code: 1 })))).toBe('stopped');
        expect(await probeEngine('docker', exec(Object.assign(new Error('spawn docker ENOENT'), { code: 'ENOENT' })))).toBe('missing');
    });
});

describe('the debugger for the engine\'s architecture', () => {
    it('reads the architecture from docker and podman', async () => {
        const exec = jest.fn(async (tool: string) => ({ stdout: tool === 'docker' ? 'aarch64\n' : 'amd64\n', stderr: '' }));
        expect(await engineArchitecture('docker', exec)).toBe('aarch64');
        expect(exec).toHaveBeenLastCalledWith('docker', ['info', '--format', '{{.Architecture}}'], expect.anything());
        expect(await engineArchitecture('podman', exec)).toBe('amd64');
        expect(exec).toHaveBeenLastCalledWith('podman', ['info', '--format', '{{.Host.Arch}}'], expect.anything());
    });

    it('picks netcoredbg\'s Linux build for it; none for other architectures', () => {
        expect(netcoredbgAsset('x86_64')).toBe('netcoredbg-linux-amd64.tar.gz');
        expect(netcoredbgAsset('amd64')).toBe('netcoredbg-linux-amd64.tar.gz');
        expect(netcoredbgAsset('aarch64')).toBe('netcoredbg-linux-arm64.tar.gz');
        expect(netcoredbgAsset('arm64')).toBe('netcoredbg-linux-arm64.tar.gz');
        expect(netcoredbgAsset('s390x')).toBeUndefined();
    });
});
