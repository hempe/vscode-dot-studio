const settings: Record<string, unknown> = {};
vi.mock('vscode', () => ({
    workspace: { getConfiguration: (section: string) => ({ get: (key: string) => settings[`${section}.${key}`] }) },
    l10n: { t: (text: string) => text },
}), { virtual: true });
const execFile = vi.fn();
vi.mock('child_process', () => ({ execFile: (...args: unknown[]) => execFile(...args) }));

import { beforeEach, describe, expect, it, vi } from "vitest";

import { dotnetProxyEnvironment } from '../../../../services/nuget/proxyEnvironment';
import { execDotnet } from '../../../../services/nuget/dotnetCli';

const PROXY_VARIABLES = ['HTTP_PROXY', 'http_proxy', 'HTTPS_PROXY', 'https_proxy'];

describe('dotnetProxyEnvironment (#186)', () => {
    it('gives dotnet VS Code\'s http.proxy in all four spellings, credentials included', () => {
        const env = dotnetProxyEnvironment({ PATH: '/bin' }, { proxy: 'http://me:secret@proxy:3128' });
        for (const name of PROXY_VARIABLES) expect(env[name]).toBe('http://me:secret@proxy:3128');
        expect(env.PATH).toBe('/bin');
    });

    it('the setting wins over the environment, as it does for VS Code\'s own requests', () => {
        const env = dotnetProxyEnvironment({ HTTPS_PROXY: 'http://old:1', http_proxy: 'http://old:1' }, { proxy: 'http://new:2' });
        for (const name of PROXY_VARIABLES) expect(env[name]).toBe('http://new:2');
    });

    it('http.noProxy becomes NO_PROXY (comma-separated)', () => {
        const env = dotnetProxyEnvironment({}, { proxy: 'http://proxy:3128', noProxy: ['localhost', '.corp.example'] });
        expect(env.NO_PROXY).toBe('localhost,.corp.example');
        expect(env.no_proxy).toBe('localhost,.corp.example');
    });

    it('without the setting (blank too) or with http.proxySupport off the environment stays as it is', () => {
        const base = { HTTPS_PROXY: 'http://env:1', NO_PROXY: 'x' };
        expect(dotnetProxyEnvironment(base, {})).toEqual(base);
        expect(dotnetProxyEnvironment(base, { proxy: '  ' })).toEqual(base);
        expect(dotnetProxyEnvironment(base, { proxy: 'http://proxy:3128', support: 'off' })).toEqual(base);
    });

    it('does not change the environment it was given', () => {
        const base = { PATH: '/bin' };
        dotnetProxyEnvironment(base, { proxy: 'http://proxy:3128' });
        expect(base).toEqual({ PATH: '/bin' });
    });
});

describe('execDotnet', () => {
    beforeEach(() => {
        execFile.mockReset();
        execFile.mockImplementation((_file: string, _args: string[], _options: unknown, callback: (e: unknown, r: unknown) => void) => callback(null, { stdout: '', stderr: '' }));
        for (const key of Object.keys(settings)) delete settings[key];
    });

    it('runs dotnet with the proxy of VS Code\'s http.proxy setting (#186)', async () => {
        settings['http.proxy'] = 'http://me:secret@proxy:3128';
        settings['http.noProxy'] = ['localhost'];
        await execDotnet(['restore', 'App.csproj']);
        const env = execFile.mock.calls[0][2].env;
        for (const name of PROXY_VARIABLES) expect(env[name]).toBe('http://me:secret@proxy:3128');
        expect(env.NO_PROXY).toBe('localhost');
        // The rest of the environment is passed on (Windows spells it Path, so look the key up without case)
        const pathKey = (o: NodeJS.ProcessEnv) => Object.keys(o).find(k => k.toUpperCase() === 'PATH');
        expect(env[pathKey(env) ?? 'PATH']).toBe(process.env[pathKey(process.env) ?? 'PATH']);
    });

    it('adds the proxy to an environment the caller gives', async () => {
        settings['http.proxy'] = 'http://proxy:3128';
        await execDotnet(['ef'], { env: { ...process.env, DOTNET_X: '1' } });
        const env = execFile.mock.calls[0][2].env;
        expect(env.DOTNET_X).toBe('1');
        expect(env.HTTPS_PROXY).toBe('http://proxy:3128');
    });

    it('without the setting dotnet gets the environment as it is', async () => {
        await execDotnet(['restore']);
        const options = execFile.mock.calls[0][2];
        expect(options.env === undefined || options.env.HTTPS_PROXY === process.env.HTTPS_PROXY).toBe(true);
    });
});
