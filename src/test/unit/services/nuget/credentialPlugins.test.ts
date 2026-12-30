import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawn, ChildProcessWithoutNullStreams } from 'child_process';
import { askPlugin, askPlugins, CredentialPlugin, CredentialRequest, findCredentialPlugins } from '../../../../services/nuget/credentialPlugins';

const FAKE = path.resolve(__dirname, '../../../e2e/lib/fakeCredentialPlugin.mjs');
const unixIt = process.platform === 'win32' ? it.skip : it;
const request: CredentialRequest = { uri: 'https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json', isRetry: false, nonInteractive: true, canShowDialog: false };

describe('finding NuGet credential plugins as the dotnet CLI does', () => {
    let dir: string;
    beforeEach(() => { dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'plugins-'))); });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    const file = (relative: string, mode = 0o644) => {
        const full = path.join(dir, relative);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, '');
        fs.chmodSync(full, mode);
        return full;
    };

    it('takes ~/.nuget/plugins/netcore/<name>/<name>.dll, run with dotnet (DOTNET_HOST_PATH when set)', () => {
        const provider = file('home/.nuget/plugins/netcore/CredentialProvider.Microsoft/CredentialProvider.Microsoft.dll');
        file('home/.nuget/plugins/netcore/Broken/Other.dll');
        expect(findCredentialPlugins({ env: {}, platform: 'linux', home: path.join(dir, 'home') }))
            .toEqual([{ file: provider, command: 'dotnet', args: [provider, '-Plugin'] }]);
        expect(findCredentialPlugins({ env: { DOTNET_HOST_PATH: '/sdk/dotnet' }, platform: 'linux', home: path.join(dir, 'home') })[0].command).toBe('/sdk/dotnet');
    });

    // The executable bit and ':' between paths: Linux and macOS only
    unixIt('takes the executable nuget-plugin-* files on the PATH (dotnet tools)', () => {
        const tool = file('bin/nuget-plugin-azure', 0o755);
        file('bin/nuget-plugin-not-executable');
        file('bin/other-tool', 0o755);
        expect(findCredentialPlugins({ env: { PATH: path.join(dir, 'bin') }, platform: 'linux', home: path.join(dir, 'home') }))
            .toEqual([{ file: tool, command: tool, args: ['-Plugin'] }]);
    });

    it('on Windows only nuget-plugin-*.exe and .bat on the PATH; a .bat runs through cmd', () => {
        const exe = file('bin/nuget-plugin-a.exe');
        const bat = file('bin/nuget-plugin-b.bat');
        file('bin/nuget-plugin-c.ps1');
        expect(findCredentialPlugins({ env: { Path: path.join(dir, 'bin'), ComSpec: 'C:\\Windows\\system32\\cmd.exe' }, platform: 'win32', home: path.join(dir, 'home') })).toEqual([
            { file: exe, command: exe, args: ['-Plugin'] },
            { file: bat, command: 'C:\\Windows\\system32\\cmd.exe', args: ['/d', '/c', bat, '-Plugin'] },
        ]);
    });

    unixIt('NUGET_PLUGIN_PATHS replaces the conventions; NUGET_NETCORE_PLUGIN_PATHS takes precedence over it', () => {
        file('home/.nuget/plugins/netcore/P/P.dll');
        const listed = file('listed/Provider.dll');
        const tool = file('tools/nuget-plugin-x', 0o755);
        const core = file('core/Core.dll');
        const home = path.join(dir, 'home');
        expect(findCredentialPlugins({ env: { NUGET_PLUGIN_PATHS: `${listed}:${path.join(dir, 'tools')}:${path.join(dir, 'missing.dll')}` }, platform: 'linux', home }).map(p => p.file))
            .toEqual([listed, tool]);
        expect(findCredentialPlugins({ env: { NUGET_PLUGIN_PATHS: listed, NUGET_NETCORE_PLUGIN_PATHS: core }, platform: 'linux', home }).map(p => p.file)).toEqual([core]);
    });

    unixIt('a relative entry (`.` on the PATH, in NUGET_PLUGIN_PATHS) is not used: it would run a plugin from the current folder', () => {
        file('nuget-plugin-here', 0o755);
        const cwd = process.cwd();
        process.chdir(dir);
        try {
            expect(findCredentialPlugins({ env: { PATH: '.' }, platform: 'linux', home: path.join(dir, 'home') })).toEqual([]);
            expect(findCredentialPlugins({ env: { NUGET_PLUGIN_PATHS: 'nuget-plugin-here' }, platform: 'linux', home: path.join(dir, 'home') })).toEqual([]);
        } finally {
            process.chdir(cwd);
        }
    });

    it('none installed: none', () => {
        expect(findCredentialPlugins({ env: {}, platform: 'linux', home: path.join(dir, 'home') })).toEqual([]);
    });
});

describe('asking a credential plugin over NuGet\'s plugin protocol', () => {
    let dir: string;
    let log: string;
    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-ask-'));
        log = path.join(dir, 'messages.log');
    });
    // A plugin may still be closing (and writing its log) when the answer is in
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

    const fake: CredentialPlugin = { file: FAKE, command: process.execPath, args: [FAKE, '-Plugin'] };
    const withEnv = (vars: Record<string, string>) => ({
        spawnPlugin: (plugin: CredentialPlugin) => spawn(plugin.command, [...plugin.args], { stdio: 'pipe', env: { ...process.env, FAKE_PLUGIN_LOG: log, ...vars } }) as ChildProcessWithoutNullStreams,
    });
    const received = () => fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    /** Waits (with a deadline) until the plugin has received a request */
    const receivedRequest = async (method: string) => {
        const deadline = Date.now() + 10000;
        while (!(fs.existsSync(log) && received().some(m => m.Type === 'Request' && m.Method === method)) && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 50));
        }
    };

    it('goes through the handshake, initialization and claims, then gets the credentials', async () => {
        await expect(askPlugin(fake, request, withEnv({ FAKE_PLUGIN_USER: 'me', FAKE_PLUGIN_TOKEN: 'session-token' }))).resolves.toEqual({ username: 'me', password: 'session-token' });
        await receivedRequest('Close');
        const messages = received();
        expect(messages.filter(m => m.Type === 'Request').map(m => m.Method))
            .toEqual(['Handshake', 'MonitorNuGetProcessExit', 'Initialize', 'GetOperationClaims', 'SetLogLevel', 'GetAuthenticationCredentials', 'Close']);
        // The plugin's own Handshake was answered
        expect(messages.find(m => m.Type === 'Response' && m.Method === 'Handshake')?.Payload).toEqual({ ResponseCode: 'Success', ProtocolVersion: '2.0.0' });
        expect(messages.find(m => m.Method === 'Handshake' && m.Type === 'Request')?.Payload).toEqual({ ProtocolVersion: '2.0.0', MinimumProtocolVersion: '1.0.0' });
        expect(messages.find(m => m.Method === 'GetAuthenticationCredentials')?.Payload).toEqual({ Uri: request.uri, IsRetry: false, IsNonInteractive: true, CanShowDialog: false });
    });

    it('passes isRetry and an interactive request on, and hands the plugin\'s messages (a device code) to the caller', async () => {
        const messages: string[] = [];
        const signedIn = path.join(dir, 'signed-in');
        const result = await askPlugin(fake, { ...request, isRetry: true, nonInteractive: false, canShowDialog: true },
            { ...withEnv({ FAKE_PLUGIN_MODE: 'signin', FAKE_PLUGIN_SIGNED_IN: signedIn }), onMessage: text => messages.push(text) });
        expect(result).toEqual({ username: 'fake', password: 'provider-token' });
        expect(messages).toEqual([expect.stringContaining('enter the code FAKE1234')]);
        expect(received().find(m => m.Method === 'GetAuthenticationCredentials' && m.Type === 'Request')?.Payload).toMatchObject({ IsRetry: true, IsNonInteractive: false, CanShowDialog: true });
        expect(received().find(m => m.Method === 'Log' && m.Type === 'Response')?.Payload).toEqual({ ResponseCode: 'Success' });
    });

    it.each([
        ['has nothing for the source (NotFound)', 'none'],
        ['does not claim Authentication', 'noclaim'],
        ['signs in only when it may ask the user', 'signin'],
    ])('none when the plugin %s', async (_name, mode) => {
        await expect(askPlugin(fake, request, withEnv({ FAKE_PLUGIN_MODE: mode, FAKE_PLUGIN_SIGNED_IN: path.join(dir, 'never') }))).resolves.toBeUndefined();
    });

    it('gives up on a plugin that stops answering, and on one that does not start', async () => {
        await expect(askPlugin(fake, request, { ...withEnv({ FAKE_PLUGIN_MODE: 'silent' }), idleTimeoutMs: 1500 })).resolves.toBeUndefined();
        await expect(askPlugin({ file: '/nowhere/nuget-plugin-x', command: '/nowhere/nuget-plugin-x', args: ['-Plugin'] }, request)).resolves.toBeUndefined();
    });

    it('a cancelled sign-in stops the plugin', async () => {
        let stop: () => void = () => undefined;
        const asked = askPlugin(fake, request, { ...withEnv({ FAKE_PLUGIN_MODE: 'silent' }), cancel: { onCancel: s => { stop = s; } } });
        await receivedRequest('GetAuthenticationCredentials');
        stop();
        await expect(asked).resolves.toBeUndefined();
    });

    it('asks the plugins in order until one has credentials', async () => {
        const none: CredentialPlugin = { file: 'none', command: process.execPath, args: [FAKE, '-Plugin'] };
        let calls = 0;
        const result = await askPlugins([none, fake], request, {
            spawnPlugin: plugin => {
                calls++;
                return spawn(plugin.command, [...plugin.args], { stdio: 'pipe', env: { ...process.env, FAKE_PLUGIN_MODE: plugin === none ? 'none' : 'token' } }) as ChildProcessWithoutNullStreams;
            },
        });
        expect(result).toEqual({ username: 'fake', password: 'provider-token' });
        expect(calls).toBe(2);
    });
});
