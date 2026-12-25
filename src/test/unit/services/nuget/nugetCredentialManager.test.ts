import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const workspace = { dir: '' };
vi.mock('vscode', () => ({
    workspace: { get workspaceFolders() { return [{ uri: { fsPath: workspace.dir } }]; } },
    window: {},
    env: {},
}), { virtual: true });
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));
const dpapi = { decrypt: vi.fn(async (_value: string) => undefined as string | undefined) };
vi.mock('../../../../services/nuget/dpapi', () => ({ decryptNuGetPassword: (value: string) => dpapi.decrypt(value) }));

import { NuGetCredentialManager } from '../../../../services/nuget/nugetCredentialManager';
import { setFeedSources } from '../../../../services/nuget/feedAuth';
import { invalidateNuGetCaches } from '../../../../services/nuget/nugetCaches';
import { CredentialPlugin } from '../../../../services/nuget/credentialPlugins';
import { setSecretStorageVariables } from '../../../../services/nuget/nugetCredentials';

const FAKE = path.resolve(__dirname, '../../../e2e/lib/fakeCredentialPlugin.mjs');
const FEED = 'https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json';
const source = { name: 'Contoso', url: FEED, enabled: true, isLocal: false };
const basic = (user: string, password: string) => Buffer.from(`${user}:${password}`).toString('base64');
const config = (credentials = '') => `<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <packageSources>
    <add key="Contoso" value="${FEED}" />
  </packageSources>
${credentials}</configuration>
`;

describe('NuGet manager credentials: NuGet.Config, DPAPI and the credential plugins', () => {
    let log: string;
    let spawned: number;
    const fake: CredentialPlugin = { file: FAKE, command: process.execPath, args: [FAKE, '-Plugin'] };
    const saved = { ...process.env };

    beforeEach(() => {
        workspace.dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'credmanager-')));
        log = path.join(workspace.dir, 'plugin.log');
        Object.assign(process.env, { FAKE_PLUGIN_LOG: log, FAKE_PLUGIN_MODE: 'token', FAKE_PLUGIN_USER: 'fake', FAKE_PLUGIN_TOKEN: 'session-1' });
        spawned = 0;
        NuGetCredentialManager.resetForTests(() => { spawned++; return [fake]; });
        setFeedSources(async () => [source]);
        fs.writeFileSync(path.join(workspace.dir, 'nuget.config'), config());
        dpapi.decrypt.mockReset();
        dpapi.decrypt.mockResolvedValue(undefined);
    });
    afterEach(() => {
        for (const key of ['FAKE_PLUGIN_LOG', 'FAKE_PLUGIN_MODE', 'FAKE_PLUGIN_USER', 'FAKE_PLUGIN_TOKEN', 'FAKE_PLUGIN_SIGNED_IN']) {
            if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
        }
        fs.rmSync(workspace.dir, { recursive: true, force: true });
    });

    const authRequests = () => fs.existsSync(log)
        ? fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)).filter(m => m.Type === 'Request' && m.Method === 'GetAuthenticationCredentials').map(m => m.Payload)
        : [];

    it('no credentials at first: the plugins are only asked after the feed rejects a request (as NuGet does)', async () => {
        await expect(NuGetCredentialManager.getSourceToken(source)).resolves.toBeUndefined();
        expect(authRequests()).toEqual([]);
    });

    it('after a 401: asks the plugin without prompting, keeps the token in memory for the next requests', async () => {
        await expect(NuGetCredentialManager.tokenAfterRejection(`${FEED.replace('index.json', '')}query?q=x`, undefined)).resolves.toBe(basic('fake', 'session-1'));
        expect(authRequests()).toEqual([{ Uri: FEED, IsRetry: false, IsNonInteractive: true, CanShowDialog: false }]);
        await expect(NuGetCredentialManager.getSourceToken(source)).resolves.toBe(basic('fake', 'session-1'));
        // A request that was on its way with no token gets the known one without asking again
        await expect(NuGetCredentialManager.tokenAfterRejection(FEED, undefined)).resolves.toBe(basic('fake', 'session-1'));
        expect(authRequests()).toHaveLength(1);
    });

    it('many rejected requests at once ask the plugin once', async () => {
        const answers = await Promise.all([1, 2, 3, 4].map(() => NuGetCredentialManager.tokenAfterRejection(FEED, undefined)));
        expect(new Set(answers)).toEqual(new Set([basic('fake', 'session-1')]));
        expect(authRequests()).toHaveLength(1);
    });

    it('the plugin\'s token rejected: asks once more with isRetry; the same token again counts as none', async () => {
        await NuGetCredentialManager.tokenAfterRejection(FEED, undefined);
        process.env.FAKE_PLUGIN_TOKEN = 'session-2';
        await expect(NuGetCredentialManager.tokenAfterRejection(FEED, basic('fake', 'session-1'))).resolves.toBe(basic('fake', 'session-2'));
        expect(authRequests()[1]).toMatchObject({ IsRetry: true, IsNonInteractive: true });
        await expect(NuGetCredentialManager.tokenAfterRejection(FEED, basic('fake', 'session-2'))).resolves.toBeUndefined();
        await expect(NuGetCredentialManager.getSourceToken(source)).resolves.toBeUndefined();
    });

    it('a plugin without a sign-in is not asked again for a while; Refresh asks again', async () => {
        process.env.FAKE_PLUGIN_MODE = 'none';
        await expect(NuGetCredentialManager.tokenAfterRejection(FEED, undefined)).resolves.toBeUndefined();
        await expect(NuGetCredentialManager.tokenAfterRejection(FEED, undefined)).resolves.toBeUndefined();
        expect(authRequests()).toHaveLength(1);
        await invalidateNuGetCaches();
        process.env.FAKE_PLUGIN_MODE = 'token';
        await expect(NuGetCredentialManager.tokenAfterRejection(FEED, undefined)).resolves.toBe(basic('fake', 'session-1'));
    });

    it('Sign In lets the plugin ask the user (device code), and the token is used from then on', async () => {
        process.env.FAKE_PLUGIN_MODE = 'signin';
        process.env.FAKE_PLUGIN_SIGNED_IN = path.join(workspace.dir, 'signed-in');
        await expect(NuGetCredentialManager.tokenAfterRejection(FEED, undefined)).resolves.toBeUndefined();
        const messages: string[] = [];
        await expect(NuGetCredentialManager.signIn(source, { onMessage: text => messages.push(text) })).resolves.toBe(true);
        expect(messages.join()).toContain('FAKE1234');
        expect(authRequests().slice(-1)[0]).toEqual({ Uri: FEED, IsRetry: false, IsNonInteractive: false, CanShowDialog: true });
        await expect(NuGetCredentialManager.getSourceToken(source)).resolves.toBe(basic('fake', 'session-1'));
    });

    it('a ClearTextPassword in NuGet.Config comes first, and the plugins do not replace it when the feed rejects it', async () => {
        fs.writeFileSync(path.join(workspace.dir, 'nuget.config'), config('  <packageSourceCredentials>\n    <Contoso>\n      <add key="Username" value="me" />\n      <add key="ClearTextPassword" value="pat" />\n    </Contoso>\n  </packageSourceCredentials>\n'));
        await expect(NuGetCredentialManager.getSourceToken(source)).resolves.toBe(basic('me', 'pat'));
        await expect(NuGetCredentialManager.tokenAfterRejection(FEED, basic('me', 'pat'))).resolves.toBeUndefined();
        expect(authRequests()).toEqual([]);
    });

    it('an encrypted Password is sent decrypted when DPAPI can decrypt it (Windows), with its Username', async () => {
        fs.writeFileSync(path.join(workspace.dir, 'nuget.config'), config('  <packageSourceCredentials>\n    <Contoso>\n      <add key="Username" value="me" />\n      <add key="Password" value="AQAAANCMnd8B" />\n    </Contoso>\n  </packageSourceCredentials>\n'));
        dpapi.decrypt.mockResolvedValue('decrypted-pat');
        await expect(NuGetCredentialManager.getSourceToken(source)).resolves.toBe(basic('me', 'decrypted-pat'));
        expect(dpapi.decrypt).toHaveBeenCalledWith('AQAAANCMnd8B');
    });

    it('an encrypted Password that can\'t be decrypted (not Windows, another user) counts as none: the plugins are asked', async () => {
        fs.writeFileSync(path.join(workspace.dir, 'nuget.config'), config('  <packageSourceCredentials>\n    <Contoso>\n      <add key="Username" value="me" />\n      <add key="Password" value="AQAAANCMnd8B" />\n    </Contoso>\n  </packageSourceCredentials>\n'));
        await expect(NuGetCredentialManager.getSourceToken(source)).resolves.toBeUndefined();
        await expect(NuGetCredentialManager.tokenAfterRejection(FEED, undefined)).resolves.toBe(basic('fake', 'session-1'));
    });

    it('no plugin installed: nothing to ask, no Sign In', async () => {
        NuGetCredentialManager.resetForTests(() => []);
        expect(NuGetCredentialManager.hasCredentialPlugins()).toBe(false);
        await expect(NuGetCredentialManager.tokenAfterRejection(FEED, undefined)).resolves.toBeUndefined();
        expect(spawned).toBe(0);
    });

    it('a token in Secret Storage (#160) is sent like a ClearTextPassword, and the plugins are not asked when the feed rejects it', async () => {
        const variable = 'NuGetPackageSourceCredentials_Contoso';
        setSecretStorageVariables(new Map([[variable, { value: 'Username=me;Password=stored', url: FEED }]]));
        process.env[variable] = 'Username=me;Password=stored';
        try {
            await expect(NuGetCredentialManager.getSourceToken(source)).resolves.toBe(basic('me', 'stored'));
            await expect(NuGetCredentialManager.tokenAfterRejection(FEED, basic('me', 'stored'))).resolves.toBeUndefined();
            expect(spawned).toBe(0);
        } finally {
            delete process.env[variable];
            setSecretStorageVariables(new Map());
        }
    });

    it('a URL of no configured source: nothing', async () => {
        await expect(NuGetCredentialManager.tokenAfterRejection('https://elsewhere.example/v3/index.json', undefined)).resolves.toBeUndefined();
        expect(authRequests()).toEqual([]);
    });
});
