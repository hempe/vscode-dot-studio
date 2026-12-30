import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * Credentials never go over plain http:// (user decision, security review D2): not the NuGet.Config's ClearTextPassword, not
 * NuGetPackageSourceCredentials_<name>, not a DPAPI-decrypted Password, not a credential plugin's token; plugins are not asked
 * for an http:// feed, and the user is told, naming the feed, also when the source has allowInsecureConnections.
 */
const ui = { warnings: [] as string[], actions: [] as string[][], choices: [] as (string | undefined)[], opened: [] as string[] };
const workspace = { dir: '' };

vi.mock('vscode', () => ({
    workspace: { get workspaceFolders() { return [{ uri: { fsPath: workspace.dir } }]; } },
    window: {
        showWarningMessage: async (message: string, ...items: unknown[]) => {
            ui.warnings.push(message);
            if (typeof items[0] === 'object') {
                items.shift();
            }
            ui.actions.push(items as string[]);
            return ui.choices.shift();
        },
        showInformationMessage: async () => undefined,
        showTextDocument: async (uri: { fsPath: string }) => { ui.opened.push(uri.fsPath); },
    },
    env: { openExternal: async () => true },
    Uri: { file: (p: string) => ({ fsPath: p }), parse: (u: string) => u },
    Position: class { constructor(public line: number, public character: number) { } },
    Range: class { constructor(public start: unknown, public end: unknown) { } },
}));

/** The environment and home the credentials are read with: never the real ones */
const credentialEnv = { env: {} as NodeJS.ProcessEnv, home: '' };
vi.mock('../../../../services/nuget/nugetCredentials', async () => {
    const actual = await vi.importActual<typeof import('../../../../services/nuget/nugetCredentials')>('../../../../services/nuget/nugetCredentials');
    return {
        ...actual,
        readSourceCredential: (sourceName: string, startDir: string) => actual.readSourceCredential(sourceName, startDir, credentialEnv.env, credentialEnv.home, 'linux'),
        nugetConfigFiles: (startDir: string) => actual.nugetConfigFiles(startDir, credentialEnv.home, credentialEnv.env),
        userConfigDir: () => actual.userConfigDir(credentialEnv.home, credentialEnv.env),
    };
});
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));
const dpapi = { decrypt: vi.fn(async (_value: string) => undefined as string | undefined) };
vi.mock('../../../../services/nuget/dpapi', () => ({ decryptNuGetPassword: (value: string) => dpapi.decrypt(value) }));

import { reportRejectedCredentials, reportRejectedInOutput, setFeedSources } from '../../../../services/nuget/feedAuth';
import { NuGetCredentialManager } from '../../../../services/nuget/nugetCredentialManager';
import { CredentialPlugin } from '../../../../services/nuget/credentialPlugins';
import { invalidateNuGetCaches } from '../../../../services/nuget/nugetCaches';

const HTTP_FEED = 'http://packages.contoso.local/v3/index.json';
const HTTPS_FEED = 'https://packages.contoso.local/v3/index.json';
const NOT_SENT = "NuGet feed 'Plain' has credentials, but its URL is http://: they are not sent over an unencrypted connection, also not with allowInsecureConnections. Change the source to the feed's https:// URL.";
const basic = (user: string, password: string) => Buffer.from(`${user}:${password}`).toString('base64');

describe('no credentials over http:// feeds', () => {
    let configFile: string;
    let pluginRuns: number;
    let feedUrl: string;
    const plugin: CredentialPlugin = { file: 'fake', command: 'never-run', args: [] };
    const source = () => ({ name: 'Plain', url: feedUrl, enabled: true, isLocal: false });

    const writeConfig = (credentials: string, extra = '') => fs.writeFileSync(configFile, `<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <packageSources>
    <add key="Plain" value="${feedUrl}"${extra} />
  </packageSources>
${credentials ? `  <packageSourceCredentials>\n    <Plain>\n${credentials}    </Plain>\n  </packageSourceCredentials>\n` : ''}</configuration>
`);
    const clearText = '      <add key="Username" value="me" />\n      <add key="ClearTextPassword" value="pat" />\n';
    const encrypted = '      <add key="Username" value="me" />\n      <add key="Password" value="AQAAANCMnd8B" />\n';

    beforeEach(async () => {
        Object.assign(ui, { warnings: [], actions: [], choices: [], opened: [] });
        workspace.dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'httpcreds-')));
        credentialEnv.env = {};
        credentialEnv.home = path.join(workspace.dir, 'home');
        configFile = path.join(workspace.dir, 'nuget.config');
        feedUrl = HTTP_FEED;
        pluginRuns = 0;
        // A plugin that would answer: the tests check it is never started for an http:// feed
        NuGetCredentialManager.resetForTests(() => { pluginRuns++; return [plugin]; });
        setFeedSources(async () => [source()]);
        dpapi.decrypt.mockReset();
        dpapi.decrypt.mockResolvedValue('decrypted-pat');
        await invalidateNuGetCaches();
    });
    afterEach(() => { fs.rmSync(workspace.dir, { recursive: true, force: true }); });

    it('a ClearTextPassword is not sent to an http:// feed, and the user is told, naming the feed', async () => {
        writeConfig(clearText);
        await expect(NuGetCredentialManager.getSourceToken(source())).resolves.toBeUndefined();
        await waitFor(() => ui.warnings.length > 0);
        expect(ui.warnings).toEqual([NOT_SENT]);
        expect(ui.actions[0]).toContain('Open NuGet.Config');
    });

    it('the same with allowInsecureConnections="true" on the source', async () => {
        writeConfig(clearText, ' allowInsecureConnections="true"');
        await expect(NuGetCredentialManager.getSourceToken(source())).resolves.toBeUndefined();
        await waitFor(() => ui.warnings.length > 0);
        expect(ui.warnings).toEqual([NOT_SENT]);
    });

    it('NuGetPackageSourceCredentials_<name> is not sent to an http:// feed', async () => {
        writeConfig('');
        credentialEnv.env = { NuGetPackageSourceCredentials_Plain: 'Username=me;Password=env-pat' };
        await expect(NuGetCredentialManager.getSourceToken(source())).resolves.toBeUndefined();
        await waitFor(() => ui.warnings.length > 0);
        expect(ui.warnings).toEqual([NOT_SENT]);
    });

    it('an encrypted Password is not decrypted for an http:// feed', async () => {
        writeConfig(encrypted);
        await expect(NuGetCredentialManager.getSourceToken(source())).resolves.toBeUndefined();
        expect(dpapi.decrypt).not.toHaveBeenCalled();
        await waitFor(() => ui.warnings.length > 0);
        expect(ui.warnings).toEqual([NOT_SENT]);
    });

    it('tells it once (many requests per search), and again after Refresh', async () => {
        writeConfig(clearText);
        await Promise.all([1, 2, 3].map(() => NuGetCredentialManager.getSourceToken(source())));
        await waitFor(() => ui.warnings.length > 0);
        await NuGetCredentialManager.getSourceToken(source());
        expect(ui.warnings).toHaveLength(1);
        await invalidateNuGetCaches();
        await NuGetCredentialManager.getSourceToken(source());
        await waitFor(() => ui.warnings.length > 1);
        expect(ui.warnings).toHaveLength(2);
    });

    it('an http:// feed without credentials (a local test feed) works as before, without a message', async () => {
        writeConfig('');
        await expect(NuGetCredentialManager.getSourceToken(source())).resolves.toBeUndefined();
        expect(ui.warnings).toEqual([]);
    });

    it('an http:// feed on this machine (localhost, 127.0.0.1) gets its credentials: they do not cross the network', async () => {
        for (const url of ['http://localhost:5555/v3/index.json', 'http://127.0.0.1:5555/v3/index.json']) {
            feedUrl = url;
            writeConfig(clearText);
            await expect(NuGetCredentialManager.getSourceToken(source())).resolves.toBe(basic('me', 'pat'));
        }
        expect(ui.warnings).toEqual([]);
    });

    it('the credential plugins are not asked after a 401 of an http:// feed', async () => {
        writeConfig('');
        await expect(NuGetCredentialManager.tokenAfterRejection(HTTP_FEED, undefined)).resolves.toBeUndefined();
        await expect(NuGetCredentialManager.tokenAfterRejection('http://packages.contoso.local/v3/query?q=x', undefined)).resolves.toBeUndefined();
        expect(pluginRuns).toBe(0);
    });

    it('nor for an http:// address an https:// feed\'s service index names', async () => {
        feedUrl = HTTPS_FEED;
        writeConfig('');
        await expect(NuGetCredentialManager.tokenAfterRejection('http://packages.contoso.local/v3/query?q=x', undefined)).resolves.toBeUndefined();
        expect(pluginRuns).toBe(0);
    });

    it('Sign In does nothing for an http:// feed', async () => {
        writeConfig('');
        await expect(NuGetCredentialManager.signIn(source())).resolves.toBe(false);
        expect(pluginRuns).toBe(0);
    });

    it('an https:// feed still gets its ClearTextPassword', async () => {
        feedUrl = HTTPS_FEED;
        writeConfig(clearText);
        await expect(NuGetCredentialManager.getSourceToken(source())).resolves.toBe(basic('me', 'pat'));
        expect(ui.warnings).toEqual([]);
    });

    it('a 401 from an http:// feed without credentials says they would not be sent, with no Sign In or Enter Token', async () => {
        writeConfig('');
        await reportRejectedCredentials('http://packages.contoso.local/v3/query?q=x', 401);
        expect(ui.warnings).toEqual(["NuGet feed 'Plain' needs credentials (401 Unauthorized), but its URL is http://: credentials are not sent over an unencrypted connection, also not with allowInsecureConnections. Change the source to the feed's https:// URL."]);
        expect(ui.actions[0]).not.toContain('Sign In');
        expect(ui.actions[0]).not.toContain('Enter Token...');
    });

    it('a 401 from an http:// feed with credentials says they were not sent (not that they expired)', async () => {
        writeConfig(clearText);
        ui.choices = ['Open NuGet.Config'];
        await reportRejectedCredentials(HTTP_FEED, 401);
        expect(ui.warnings).toEqual([NOT_SENT]);
        expect(ui.actions[0]).not.toContain('Enter New Token...');
        expect(ui.opened).toEqual([configFile]);
    });

    it('dotnet output with a 401 from an http:// feed gets the same message', async () => {
        writeConfig('');
        // The 401 message of the test before is not repeated within a minute
        vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61000);
        await reportRejectedInOutput(`error NU1301: Unable to load the service index for source ${HTTP_FEED}.\n  Response status code does not indicate success: 401 (Unauthorized).`);
        vi.restoreAllMocks();
        expect(ui.warnings).toEqual([expect.stringContaining("but its URL is http://")]);
    });
});

async function waitFor(condition: () => boolean, timeoutMs = 5000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!condition()) {
        if (Date.now() > deadline) {
            throw new Error('Timed out');
        }
        await new Promise(resolve => setTimeout(resolve, 10));
    }
}
